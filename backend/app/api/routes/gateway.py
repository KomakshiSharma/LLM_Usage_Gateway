from datetime import datetime, timezone
import hashlib
import time
import uuid
import httpx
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

router = APIRouter(prefix="/v1", tags=["LLM Gateway"])

_MODEL_PRICING_PER_1K: dict[str, tuple[float, float]] = {
    "gpt-4o": (0.0025, 0.01),
    "gpt-4o-mini": (0.00015, 0.0006),
    "claude-3-5-sonnet": (0.003, 0.015),
    "claude-3-5-haiku": (0.0008, 0.004),
}


def _resolve_provider(model: str, explicit_provider: str | None) -> str:
    if explicit_provider:
        return explicit_provider
    lowered = model.lower()
    if "claude" in lowered:
        return "anthropic"
    return "openai"


def _estimate_cost(model: str, input_tokens: int, output_tokens: int) -> float:
    in_rate, out_rate = _MODEL_PRICING_PER_1K.get(model, (0.002, 0.006))
    return round((input_tokens / 1000.0) * in_rate + (output_tokens / 1000.0) * out_rate, 6)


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


def _call_upstream_provider(
    provider: str, payload: ChatCompletionRequest
) -> tuple[str, int, int]:
    if provider == "openai":
        if not settings.openai_api_key:
            raise APIError(
                "PROVIDER_ERROR",
                "OpenAI provider API key is not configured on the server.",
                status.HTTP_502_BAD_GATEWAY,
            )
        body: dict[str, object] = {
            "model": payload.model,
            "messages": [m.model_dump() for m in payload.messages],
            "temperature": payload.temperature,
        }
        if payload.max_tokens is not None:
            body["max_tokens"] = payload.max_tokens
        try:
            res = httpx.post(
                "https://api.openai.com/v1/chat/completions",
                headers={
                    "Authorization": f"Bearer {settings.openai_api_key}",
                    "Content-Type": "application/json",
                },
                json=body,
                timeout=30.0,
            )
        except httpx.HTTPError as exc:
            raise APIError(
                "PROVIDER_ERROR",
                "Failed to reach OpenAI provider.",
                status.HTTP_502_BAD_GATEWAY,
            ) from exc

        if res.status_code >= 400:
            raise APIError(
                "PROVIDER_ERROR",
                f"Upstream provider returned HTTP {res.status_code}.",
                status.HTTP_502_BAD_GATEWAY,
            )
        data = res.json()
        choices = data.get("choices") or []
        content = (
            choices[0].get("message", {}).get("content", "")
            if choices
            else ""
        )
        usage = data.get("usage") or {}
        return (
            str(content),
            int(usage.get("prompt_tokens") or 0),
            int(usage.get("completion_tokens") or 0),
        )

    if not settings.anthropic_api_key:
        raise APIError(
            "PROVIDER_ERROR",
            "Anthropic provider API key is not configured on the server.",
            status.HTTP_502_BAD_GATEWAY,
        )

    system_parts = [m.content for m in payload.messages if m.role == "system"]
    chat_messages = [
        {"role": m.role, "content": m.content}
        for m in payload.messages
        if m.role != "system"
    ]
    if not chat_messages:
        chat_messages = [{"role": "user", "content": "\n".join(system_parts)}]
        system_parts = []

    body = {
        "model": payload.model,
        "messages": chat_messages,
        "max_tokens": payload.max_tokens or 1024,
        "temperature": payload.temperature,
    }
    if system_parts:
        body["system"] = "\n".join(system_parts)

    try:
        res = httpx.post(
            "https://api.anthropic.com/v1/messages",
            headers={
                "x-api-key": settings.anthropic_api_key,
                "anthropic-version": "2023-06-01",
                "Content-Type": "application/json",
            },
            json=body,
            timeout=30.0,
        )
    except httpx.HTTPError as exc:
        raise APIError(
            "PROVIDER_ERROR",
            "Failed to reach Anthropic provider.",
            status.HTTP_502_BAD_GATEWAY,
        ) from exc

    if res.status_code >= 400:
        raise APIError(
            "PROVIDER_ERROR",
            f"Upstream provider returned HTTP {res.status_code}.",
            status.HTTP_502_BAD_GATEWAY,
        )
    data = res.json()
    blocks = data.get("content") or []
    content = "".join(
        str(block.get("text", ""))
        for block in blocks
        if isinstance(block, dict) and block.get("type") == "text"
    )
    usage = data.get("usage") or {}
    return (
        content,
        int(usage.get("input_tokens") or 0),
        int(usage.get("output_tokens") or 0),
    )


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
        .filter(UsageRecord.tenant_id == tenant.id)
        .scalar()
    )
    spent = float(spent_raw or 0.0)
    if spent >= float(quota.monthly_budget):
        raise APIError(
            "QUOTA_EXCEEDED",
            "Your monthly usage quota has been exceeded.",
            status.HTTP_429_TOO_MANY_REQUESTS,
        )

    provider = _resolve_provider(payload.model, payload.provider)
    content, input_tokens, output_tokens = _call_upstream_provider(provider, payload)
    total_tokens = input_tokens + output_tokens
    cost = _estimate_cost(payload.model, input_tokens, output_tokens)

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
