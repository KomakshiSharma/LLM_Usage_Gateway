from dataclasses import dataclass
from fastapi import Depends, Header
from sqlalchemy.orm import Session

from app.core.errors import APIError
from app.core.security import decode_access_token
from app.database.session import get_db
from app.models.user import User


@dataclass(frozen=True)
class AuthenticatedPrincipal:
    user: User
    token_jti: str
    token_exp: int


def _extract_bearer_token(authorization: str | None) -> str:
    if not authorization:
        raise APIError("UNAUTHORIZED", "Invalid or missing authentication.", 401)
    scheme, _, token = authorization.partition(" ")
    if scheme.lower() != "bearer" or not token.strip():
        raise APIError("UNAUTHORIZED", "Invalid or missing authentication.", 401)
    return token.strip()


def get_current_principal(
    authorization: str | None = Header(default=None),
    db: Session = Depends(get_db),
) -> AuthenticatedPrincipal:
    token = _extract_bearer_token(authorization)
    claims = decode_access_token(token)

    user = db.query(User).filter(User.id == claims["sub"]).first()
    if not user or not user.is_active:
        raise APIError("UNAUTHORIZED", "Invalid or missing authentication.", 401)

    return AuthenticatedPrincipal(
        user=user,
        token_jti=claims["jti"],
        token_exp=claims["exp"],
    )


def get_current_user(
    principal: AuthenticatedPrincipal = Depends(get_current_principal),
) -> User:
    return principal.user
