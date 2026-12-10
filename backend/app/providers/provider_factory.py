from app.providers.anthropic import AnthropicProvider
from app.providers.base import Provider
from app.providers.openai import OpenAIProvider

_PROVIDERS: dict[str, Provider] = {"openai": OpenAIProvider(), "anthropic": AnthropicProvider()}


def get_provider(model: str, explicit: str | None = None) -> Provider:
    name = explicit or ("anthropic" if "claude" in model.lower() else "openai")
    return _PROVIDERS[name]
