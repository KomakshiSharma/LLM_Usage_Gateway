
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, Request, status
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api.dependencies import AuthenticatedPrincipal, get_current_principal
from app.config import settings
from app.core.errors import APIError
from app.core.security import (
    clear_login_rate_limit,
    create_access_token,
    enforce_login_rate_limit,
    hash_password,
    record_failed_login,
    revoke_token,
    verify_dummy_password,
    verify_password,
)
from app.database.session import get_db
from app.models.quota import Quota
from app.models.tenant import Tenant
from app.models.user import User
from app.schemas.auth import (
    AuthResponse,
    AuthTokenData,
    LoginRequest,
    LogoutResponse,
    MeResponse,
    RegisterRequest,
    UserPublic,
)

_REMEMBER_ME_EXPIRE_MINUTES = 60 * 24 * 7

router = APIRouter(prefix="/auth", tags=["Authentication"])


def _client_ip(request: Request) -> str:
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        first = forwarded.split(",")[0].strip()
        if first:
            return first
    return request.client.host if request.client else "unknown"


@router.post(
    "/register",
    response_model=AuthResponse,
    status_code=status.HTTP_201_CREATED,
)
def register(
    payload: RegisterRequest,
    db: Session = Depends(get_db),
) -> AuthResponse:

    existing = db.query(User).filter(User.email == payload.email).first()

    if existing:
        raise APIError(
            "VALIDATION_ERROR",
            "An account with this email already exists.",
            status.HTTP_409_CONFLICT,
        )

    tenant_label = (
        payload.tenant_name
        or f"{payload.email.split('@', 1)[0]} Workspace"
    )

    tenant = Tenant(name=tenant_label[:120])
    db.add(tenant)
    db.flush()

    db.add(
        Quota(
            tenant_id=tenant.id,
            monthly_budget=100.0,
            rate_limit_rpm=60,
            currency=settings.default_currency,
        )
    )

    user = User(
        email=payload.email,
        password_hash=hash_password(payload.password),
        tenant_id=tenant.id,
        last_login_at=datetime.now(timezone.utc),
    )

    db.add(user)

    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise APIError(
            "VALIDATION_ERROR",
            "An account with this email already exists.",
            status.HTTP_409_CONFLICT,
        ) from exc

    db.refresh(user)

    token, _, _ = create_access_token(
        user_id=user.id,
        email=user.email,
        tenant_id=user.tenant_id,
        expires_minutes=(
            _REMEMBER_ME_EXPIRE_MINUTES
            if payload.remember_me
            else None
        ),
    )

    return AuthResponse(
        success=True,
        message="Registration successful",
        data=AuthTokenData(
            access_token=token,
            token_type="bearer",
            user=UserPublic(
                id=user.id,
                email=user.email,
                tenant_id=user.tenant_id,
            ),
        ),
    )


@router.post("/login", response_model=AuthResponse)
def login(
    payload: LoginRequest,
    request: Request,
    db: Session = Depends(get_db),
) -> AuthResponse:

    ip = _client_ip(request)

    enforce_login_rate_limit(ip, payload.email)

    # Check 1: Does the email exist?
    user = (
        db.query(User)
        .filter(User.email == payload.email)
        .first()
    )

    if user is None:
        verify_dummy_password(payload.password)
        record_failed_login(ip, payload.email)

        raise APIError(
            "UNAUTHORIZED",
            "Invalid email or password.",
            status.HTTP_401_UNAUTHORIZED,
        )

    # Check 2: Is the account active?
    if not user.is_active:
        verify_dummy_password(payload.password)
        record_failed_login(ip, payload.email)

        raise APIError(
            "UNAUTHORIZED",
            "Invalid email or password.",
            status.HTTP_401_UNAUTHORIZED,
        )

    # Check 3: Does the password match?
    if not verify_password(payload.password, user.password_hash):
        record_failed_login(ip, payload.email)

        raise APIError(
            "UNAUTHORIZED",
            "Invalid email or password.",
            status.HTTP_401_UNAUTHORIZED,
        )

    clear_login_rate_limit(ip, payload.email)

    user.last_login_at = datetime.now(timezone.utc)
    db.commit()

    token, _, _ = create_access_token(
        user_id=user.id,
        email=user.email,
        tenant_id=user.tenant_id,
        expires_minutes=(
            _REMEMBER_ME_EXPIRE_MINUTES
            if payload.remember_me
            else None
        ),
    )

    return AuthResponse(
        success=True,
        message="Login successful",
        data=AuthTokenData(
            access_token=token,
            token_type="bearer",
            user=UserPublic(
                id=user.id,
                email=user.email,
                tenant_id=user.tenant_id,
            ),
        ),
    )


@router.get("/me", response_model=MeResponse)
def me(
    principal: AuthenticatedPrincipal = Depends(get_current_principal),
) -> MeResponse:

    user = principal.user

    return MeResponse(
        success=True,
        data=UserPublic(
            id=user.id,
            email=user.email,
            tenant_id=user.tenant_id,
        ),
    )


@router.post("/logout", response_model=LogoutResponse)
def logout(
    principal: AuthenticatedPrincipal = Depends(get_current_principal),
) -> LogoutResponse:

    revoke_token(principal.token_jti, principal.token_exp)

    return LogoutResponse(
        success=True,
        message="Logged out successfully",
    )
