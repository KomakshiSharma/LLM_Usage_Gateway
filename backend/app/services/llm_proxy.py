from app.providers.provider_factory import get_provider
from app.schemas.gateway import ChatCompletionRequest
from app.services.cost_calculator import price_key


def forward(req: ChatCompletionRequest) -> tuple[str, str, int, int]:
    price_key(req.model)  # reject unpriced models BEFORE spending money upstream
    provider = get_provider(req.model, req.provider)
    return (provider.name, *provider.complete(req))
