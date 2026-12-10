
from pathlib import Path
from pydantic_settings import BaseSettings, SettingsConfigDict

_ROOT_ENV = Path(__file__).resolve().parents[2] / ".env"


class Settings(BaseSettings):
    app_name: str = "LLM Usage Gateway"
    app_env: str = "development"
    debug: bool = True
    frontend_url: str = "http://localhost:3000"

    database_url: str
    redis_url: str

    secret_key: str
    access_token_expire_minutes: int = 30

    openai_api_key: str = ""
    anthropic_api_key: str = ""

    stripe_secret_key: str = ""
    stripe_webhook_secret: str = ""

    default_currency: str = "USD"

    model_config = SettingsConfigDict(
        env_file=str(_ROOT_ENV),
        env_file_encoding="utf-8",
        extra="ignore"
    )


settings = Settings()

