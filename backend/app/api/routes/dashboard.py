from datetime import datetime, timezone
import hashlib
import secrets
from fastapi import APIRouter, Depends, status
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.services.quota_manager import month_start
from app.api.dependencies import get_current_user
from app.config import settings
from app.core.errors import APIError
from app.database.session import get_db
from app.models.api_key import ApiKey
from app.models.quota import Quota
from app.models.tenant import Tenant
from app.models.usage import UsageRecord
from app.models.user import User
from app.schemas.dashboard import (
    AnalyticsOverviewData,
    ApiKeyPublic,
    BillingSummaryData,
    CreateApiKeyRequest,
    CreatedApiKeyData,
    InvoiceItem,
    QuotaData,
    UpdateQuotaRequest,
    UsageItem,
)

router = APIRouter(tags=["Dashboard"])


def _iso_utc(dt: datetime | None) -> str | None:
    if dt is None:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


def _get_or_create_quota(db: Session, tenant_id: str) -> Quota:
    quota = db.query(Quota).filter(Quota.tenant_id == tenant_id).first()
    if quota is not None:
        return quota
    quota = Quota(
        tenant_id=tenant_id,
        monthly_budget=100.0,
        rate_limit_rpm=60,
        currency=settings.default_currency,
    )
    db.add(quota)
    db.commit()
    db.refresh(quota)
    return quota


def _aggregate_usage(db: Session, tenant_id: str) -> tuple[int, int, int, int, float]:
    row = (
        db.query(
            func.count(UsageRecord.id),
            func.coalesce(func.sum(UsageRecord.input_tokens), 0),
            func.coalesce(func.sum(UsageRecord.output_tokens), 0),
            func.coalesce(func.sum(UsageRecord.total_tokens), 0),
            func.coalesce(func.sum(UsageRecord.cost), 0),
        )
        .filter(UsageRecord.tenant_id == tenant_id, UsageRecord.created_at >= month_start())
        .one()
    )
    return (
        int(row[0] or 0),
        int(row[1] or 0),
        int(row[2] or 0),
        int(row[3] or 0),
        round(float(row[4] or 0), 6),
    )


def _serialize_usage(record: UsageRecord) -> UsageItem:
    return UsageItem(
        id=record.id,
        tenant_id=record.tenant_id,
        provider=record.provider,
        model=record.model,
        input_tokens=record.input_tokens,
        output_tokens=record.output_tokens,
        total_tokens=record.total_tokens,
        cost=round(float(record.cost), 6),
        currency=record.currency,
        status=record.status,
        created_at=_iso_utc(record.created_at) or "",
    )


def _serialize_api_key(api_key: ApiKey) -> ApiKeyPublic:
    return ApiKeyPublic(
        id=api_key.id,
        name=api_key.name,
        key_prefix=api_key.key_prefix,
        is_active=api_key.is_active,
        created_at=_iso_utc(api_key.created_at) or "",
        last_used_at=_iso_utc(api_key.last_used_at),
        revoked_at=_iso_utc(api_key.revoked_at),
    )


@router.get("/analytics/overview")
def analytics_overview(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, object]:
    quota = _get_or_create_quota(db, current_user.tenant_id)
    total_requests, in_tokens, out_tokens, total_tokens, total_cost = _aggregate_usage(
        db, current_user.tenant_id
    )
    budget = float(quota.monthly_budget)
    remaining = round(max(0.0, budget - total_cost), 4)

    data = AnalyticsOverviewData(
        total_requests=total_requests,
        total_input_tokens=in_tokens,
        total_output_tokens=out_tokens,
        total_tokens=total_tokens,
        total_cost=round(total_cost, 4),
        monthly_quota=round(budget, 4),
        remaining_quota=remaining,
        currency=quota.currency,
    )
    return {"success": True, "data": data.model_dump()}


@router.get("/usage")
def list_usage(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, object]:
    records = (
        db.query(UsageRecord)
        .filter(UsageRecord.tenant_id == current_user.tenant_id)
        .order_by(UsageRecord.created_at.desc())
        .limit(50)
        .all()
    )
    return {
        "success": True,
        "data": [_serialize_usage(r).model_dump() for r in records],
    }


@router.get("/usage/{usage_id}")
def get_usage_record(
    usage_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, object]:
    record = (
        db.query(UsageRecord)
        .filter(
            UsageRecord.id == usage_id,
            UsageRecord.tenant_id == current_user.tenant_id,
        )
        .first()
    )
    if not record:
        raise APIError("NOT_FOUND", "Usage record not found.", status.HTTP_404_NOT_FOUND)
    return {"success": True, "data": _serialize_usage(record).model_dump()}


@router.get("/tenants")
def list_tenants(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, object]:
    tenant = db.query(Tenant).filter(Tenant.id == current_user.tenant_id).first()
    if not tenant:
        raise APIError("NOT_FOUND", "Tenant not found.", status.HTTP_404_NOT_FOUND)
    return {
        "success": True,
        "data": [
            {
                "id": tenant.id,
                "name": tenant.name,
                "is_active": tenant.is_active,
                "created_at": _iso_utc(tenant.created_at),
            }
        ],
    }


def _build_quota_data(db: Session, quota: Quota) -> QuotaData:
    _, _, _, _, total_cost = _aggregate_usage(db, quota.tenant_id)
    budget = float(quota.monthly_budget)
    remaining = round(max(0.0, budget - total_cost), 4)
    return QuotaData(
        monthly_budget=round(budget, 4),
        used_amount=round(total_cost, 4),
        remaining_quota=remaining,
        rate_limit_rpm=quota.rate_limit_rpm,
        currency=quota.currency,
        updated_at=_iso_utc(quota.updated_at) or "",
    )


@router.get("/quotas")
def get_quotas(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, object]:
    quota = _get_or_create_quota(db, current_user.tenant_id)
    return {"success": True, "data": _build_quota_data(db, quota).model_dump()}


@router.patch("/quotas")
def update_quotas(
    payload: UpdateQuotaRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, object]:
    if payload.monthly_budget is None and payload.rate_limit_rpm is None:
        raise APIError(
            "VALIDATION_ERROR",
            "Provide at least one quota field to update.",
            status.HTTP_400_BAD_REQUEST,
        )

    quota = _get_or_create_quota(db, current_user.tenant_id)
    if payload.monthly_budget is not None:
        quota.monthly_budget = round(float(payload.monthly_budget), 4)
    if payload.rate_limit_rpm is not None:
        quota.rate_limit_rpm = payload.rate_limit_rpm
    quota.updated_at = datetime.now(timezone.utc)
    db.commit()
    db.refresh(quota)

    return {
        "success": True,
        "message": "Quota settings updated",
        "data": _build_quota_data(db, quota).model_dump(),
    }


@router.get("/billing")
def get_billing_summary(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, object]:
    quota = _get_or_create_quota(db, current_user.tenant_id)
    total_requests, _, _, _, total_cost = _aggregate_usage(db, current_user.tenant_id)
    budget = float(quota.monthly_budget)
    now = datetime.now(timezone.utc)
    period_start = now.replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    next_month = (
        period_start.replace(year=period_start.year + 1, month=1)
        if period_start.month == 12
        else period_start.replace(month=period_start.month + 1)
    )

    data = BillingSummaryData(
        tenant_id=current_user.tenant_id,
        current_period_spend=round(total_cost, 4),
        monthly_budget=round(budget, 4),
        remaining_credit=round(max(0.0, budget - total_cost), 4),
        total_requests=total_requests,
        currency=quota.currency,
        period_start=_iso_utc(period_start) or "",
        period_end=_iso_utc(next_month) or "",
    )
    return {"success": True, "data": data.model_dump()}


@router.get("/billing/invoices")
def list_invoices(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, object]:
    quota = _get_or_create_quota(db, current_user.tenant_id)
    _, _, _, _, total_cost = _aggregate_usage(db, current_user.tenant_id)
    now = datetime.now(timezone.utc)

    current_invoice = InvoiceItem(
        id=f"inv_{now.strftime('%Y%m')}_{current_user.tenant_id[-6:]}",
        period=now.strftime("%Y-%m"),
        amount=round(total_cost, 2),
        currency=quota.currency,
        status="open",
        issued_at=_iso_utc(now) or "",
    )
    return {"success": True, "data": [current_invoice.model_dump()]}


@router.get("/api-keys")
def list_api_keys(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, object]:
    keys = (
        db.query(ApiKey)
        .filter(ApiKey.tenant_id == current_user.tenant_id)
        .order_by(ApiKey.created_at.desc())
        .all()
    )
    return {
        "success": True,
        "data": [_serialize_api_key(k).model_dump() for k in keys],
    }


@router.post("/api-keys", status_code=status.HTTP_201_CREATED)
def create_api_key(
    payload: CreateApiKeyRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, object]:
    raw_secret = f"lgw_live_{secrets.token_urlsafe(24)}"
    key_hash = hashlib.sha256(raw_secret.encode("utf-8")).hexdigest()
    key_prefix = f"{raw_secret[:15]}..."

    api_key = ApiKey(
        tenant_id=current_user.tenant_id,
        name=payload.name,
        key_prefix=key_prefix,
        key_hash=key_hash,
    )
    db.add(api_key)
    db.commit()
    db.refresh(api_key)

    created = CreatedApiKeyData(
        **_serialize_api_key(api_key).model_dump(),
        api_key=raw_secret,
    )
    return {
        "success": True,
        "message": "API key generated successfully",
        "data": created.model_dump(),
    }


@router.delete("/api-keys/{key_id}")
def revoke_api_key(
    key_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, object]:
    api_key = (
        db.query(ApiKey)
        .filter(
            ApiKey.id == key_id,
            ApiKey.tenant_id == current_user.tenant_id,
        )
        .first()
    )
    if not api_key:
        raise APIError("NOT_FOUND", "API key not found.", status.HTTP_404_NOT_FOUND)

    if api_key.is_active:
        api_key.is_active = False
        api_key.revoked_at = datetime.now(timezone.utc)
        db.commit()
        db.refresh(api_key)

    return {
        "success": True,
        "message": "API key revoked",
        "data": _serialize_api_key(api_key).model_dump(),
    }
