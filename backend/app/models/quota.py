from datetime import datetime, timezone
import uuid
from sqlalchemy import DateTime, ForeignKey, Integer, Numeric, String
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database.session import Base


def _generate_quota_id() -> str:
    return f"quota_{uuid.uuid4().hex[:12]}"


class Quota(Base):
    __tablename__ = "quotas"

    id: Mapped[str] = mapped_column(
        String(64), primary_key=True, default=_generate_quota_id
    )
    tenant_id: Mapped[str] = mapped_column(
        String(64),
        ForeignKey("tenants.id", ondelete="CASCADE"),
        unique=True,
        nullable=False,
        index=True,
    )
    monthly_budget: Mapped[float] = mapped_column(
        Numeric(12, 4), default=100.0, nullable=False
    )
    rate_limit_rpm: Mapped[int] = mapped_column(Integer, default=60, nullable=False)
    currency: Mapped[str] = mapped_column(String(10), default="USD", nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        nullable=False,
    )

    tenant = relationship("Tenant", back_populates="quota")
