from contextlib import asynccontextmanager
from fastapi import FastAPI, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from redis.exceptions import RedisError
from sqlalchemy import text

from app.api.middleware import RequestContextMiddleware
from app.api.routes import auth_router, dashboard_router, gateway_router
from app.config import settings
from app.core.errors import register_exception_handlers
from app.core.security import get_redis_client
from app.database.session import SessionLocal, init_db


@asynccontextmanager
async def lifespan(_app: FastAPI):
    init_db()
    yield


OPENAPI_TAGS = [
    {"name": "Authentication", "description": "User registration, login, session, and logout."},
    {"name": "Dashboard", "description": "Tenant analytics, usage logs, quotas, billing, and API keys."},
    {"name": "LLM Gateway", "description": "API-key authenticated LLM proxy endpoints."},
    {"name": "System", "description": "Service metadata and dependency health checks."},
]

app = FastAPI(
    title=settings.app_name,
    description="Usage-based billing and cost control for LLM applications",
    version="1.0.0",
    openapi_tags=OPENAPI_TAGS,
    lifespan=lifespan,
)

register_exception_handlers(app)
app.add_middleware(RequestContextMiddleware)

cors_origins = list(
    dict.fromkeys(
        [
            settings.frontend_url,
            "http://localhost:3000",
            "http://127.0.0.1:3000",
        ]
    )
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(auth_router, prefix="/api/v1")
app.include_router(dashboard_router, prefix="/api/v1")
app.include_router(gateway_router)


@app.get("/", tags=["System"])
def root():
    return {
        "name": settings.app_name,
        "environment": settings.app_env,
        "version": "1.0.0",
        "message": "LLM Usage Gateway is running",
    }


@app.get("/health", tags=["System"])
def health():
    db_status = "ok"
    redis_status = "ok"

    db = SessionLocal()
    try:
        db.execute(text("SELECT 1"))
    except Exception:
        db_status = "error"
    finally:
        db.close()

    try:
        get_redis_client().ping()
    except (RedisError, Exception):
        redis_status = "error"

    healthy = db_status == "ok" and redis_status == "ok"
    payload = {
        "status": "healthy" if healthy else "degraded",
        "services": {
            "database": db_status,
            "redis": redis_status,
        },
    }
    return JSONResponse(
        status_code=status.HTTP_200_OK if healthy else status.HTTP_503_SERVICE_UNAVAILABLE,
        content=payload,
    )
