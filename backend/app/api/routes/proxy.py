from datetime import datetime, timezone
import hashlib
import time
import uuid
from fastapi import APIRouter, Depends, Header, status
from redis.exceptions import RedisError
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.config import settings
from app.core.errors import APIError
from app.core.security import get_redis_client
from app.database.session import get_db
from app.models.api_key import ApiKey
from app.models.quota import Quota
from app.models.tenant import Tenant
from app.models.usage import UsageRecord
from app.schemas.gateway import ChatCompletionRequest
from app.services.cost_calculator import calculate_cost
from app.services.llm_proxy import forward
from app.services.quota_manager import month_start

router = APIRouter(prefix="/v1", tags=["LLM Gateway"])


def _authenticate_api_key(
    db: Session,
    authorization: str | None,
    x_api_key: str | None,
) -> tuple[ApiKey, Tenant]:
    raw_key = ""
    if authorization:
        scheme, _, token = authorization.partition(" ")
        if scheme.lower() == "bearer":
            raw_key = token.strip()
    if not raw_key and x_api_key:
        raw_key = x_api_key.strip()

    if not raw_key:
        raise APIError(
            "INVALID_API_KEY",
            "Missing or invalid gateway API key.",
            status.HTTP_401_UNAUTHORIZED,
        )

    key_hash = hashlib.sha256(raw_key.encode("utf-8")).hexdigest()
    api_key = db.query(ApiKey).filter(ApiKey.key_hash == key_hash).first()
    if not api_key or not api_key.is_active:
        raise APIError(
            "INVALID_API_KEY",
            "Invalid or revoked gateway API key.",
            status.HTTP_401_UNAUTHORIZED,
        )

    tenant = db.query(Tenant).filter(Tenant.id == api_key.tenant_id).first()
    if not tenant or not tenant.is_active:
        raise APIError(
            "INVALID_API_KEY",
            "Tenant associated with this API key is inactive.",
            status.HTTP_401_UNAUTHORIZED,
        )

    return api_key, tenant


def _enforce_tenant_rpm(tenant_id: str, limit_rpm: int) -> None:
    window = int(time.time() // 60)
    key = f"gw:rpm:{tenant_id}:{window}"
    try:
        client = get_redis_client()
        count = client.incr(key)
        if count == 1:
            client.expire(key, 65)
        if count > limit_rpm:
            retry_after = max(1, 60 - int(time.time() % 60))
            raise APIError(
                "RATE_LIMIT_EXCEEDED",
                "Rate limit exceeded for tenant.",
                status.HTTP_429_TOO_MANY_REQUESTS,
                headers={"Retry-After": str(retry_after)},
            )
    except APIError:
        raise
    except RedisError:
        # Allow requests to proceed if Redis is temporarily unavailable
        return


@router.post("/chat/completions")
def chat_completions(
    payload: ChatCompletionRequest,
    authorization: str | None = Header(default=None),
    x_api_key: str | None = Header(default=None, alias="X-API-Key"),
    db: Session = Depends(get_db),
) -> dict[str, object]:
    api_key, tenant = _authenticate_api_key(db, authorization, x_api_key)

    quota = db.query(Quota).filter(Quota.tenant_id == tenant.id).first()
    if quota is None:
        quota = Quota(
            tenant_id=tenant.id,
            monthly_budget=100.0,
            rate_limit_rpm=60,
            currency=settings.default_currency,
        )
        db.add(quota)
        db.commit()
        db.refresh(quota)

    _enforce_tenant_rpm(tenant.id, quota.rate_limit_rpm)

    spent_raw = (
        db.query(func.coalesce(func.sum(UsageRecord.cost), 0))
        .filter(UsageRecord.tenant_id == tenant.id, UsageRecord.created_at >= month_start())
        .scalar()
    )
    spent = float(spent_raw or 0.0)
    if spent >= float(quota.monthly_budget):
        raise APIError(
            "QUOTA_EXCEEDED",
            "Your monthly usage quota has been exceeded.",
            status.HTTP_429_TOO_MANY_REQUESTS,
        )

    provider, content, input_tokens, output_tokens = forward(payload)
    total_tokens = input_tokens + output_tokens
    cost = calculate_cost(payload.model, input_tokens, output_tokens)

    now = datetime.now(timezone.utc)
    api_key.last_used_at = now
    usage_record = UsageRecord(
        tenant_id=tenant.id,
        provider=provider,
        model=payload.model,
        input_tokens=input_tokens,
        output_tokens=output_tokens,
        total_tokens=total_tokens,
        cost=cost,
        currency=quota.currency,
        status="success",
        created_at=now,
    )
    db.add(usage_record)
    db.commit()
    db.refresh(usage_record)

    return {
        "id": f"chatcmpl_{uuid.uuid4().hex[:16]}",
        "object": "chat.completion",
        "created": int(now.timestamp()),
        "model": payload.model,
        "provider": provider,
        "choices": [
            {
                "index": 0,
                "message": {"role": "assistant", "content": content},
                "finish_reason": "stop",
            }
        ],
        "usage": {
            "prompt_tokens": input_tokens,
            "completion_tokens": output_tokens,
            "total_tokens": total_tokens,
            "cost": cost,
            "currency": quota.currency,
        },
        "gateway_usage_id": usage_record.id,
    }
