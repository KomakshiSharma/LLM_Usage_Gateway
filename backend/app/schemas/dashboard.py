from pydantic import BaseModel, Field, field_validator


class CreateApiKeyRequest(BaseModel):
    name: str = Field(min_length=1, max_length=100)

    @field_validator("name")
    @classmethod
    def clean_name(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("API key name is required.")
        return cleaned


class ApiKeyPublic(BaseModel):
    id: str
    name: str
    key_prefix: str
    is_active: bool
    created_at: str
    last_used_at: str | None = None
    revoked_at: str | None = None


class CreatedApiKeyData(ApiKeyPublic):
    api_key: str


class AnalyticsOverviewData(BaseModel):
    total_requests: int
    total_input_tokens: int
    total_output_tokens: int
    total_tokens: int
    total_cost: float
    monthly_quota: float
    remaining_quota: float
    currency: str


class QuotaData(BaseModel):
    monthly_budget: float
    used_amount: float
    remaining_quota: float
    rate_limit_rpm: int
    currency: str
    updated_at: str


class UpdateQuotaRequest(BaseModel):
    monthly_budget: float | None = Field(default=None, gt=0, le=1_000_000)
    rate_limit_rpm: int | None = Field(default=None, ge=1, le=100_000)


class UsageItem(BaseModel):
    id: str
    tenant_id: str
    provider: str
    model: str
    input_tokens: int
    output_tokens: int
    total_tokens: int
    cost: float
    currency: str
    status: str
    created_at: str


class BillingSummaryData(BaseModel):
    tenant_id: str
    current_period_spend: float
    monthly_budget: float
    remaining_credit: float
    total_requests: int
    currency: str
    period_start: str
    period_end: str


class InvoiceItem(BaseModel):
    id: str
    period: str
    amount: float
    currency: str
    status: str
    issued_at: str
