from abc import ABC, abstractmethod

import httpx

from app.core.errors import APIError
from app.schemas.gateway import ChatCompletionRequest
from app.services.token_meter import read_usage


class Provider(ABC):
    name: str
    url: str

    @abstractmethod
    def api_key(self) -> str: ...

    @abstractmethod
    def headers(self, key: str) -> dict[str, str]: ...

    @abstractmethod
    def body(self, req: ChatCompletionRequest) -> dict: ...

    @abstractmethod
    def text(self, data: dict) -> str: ...

    def complete(self, req: ChatCompletionRequest) -> tuple[str, int, int]:
        key = self.api_key()
        if not key:
            raise APIError("PROVIDER_ERROR", f"{self.name} API key is not configured.", 502)
        try:
            res = httpx.post(self.url, headers=self.headers(key), json=self.body(req), timeout=30.0)
        except httpx.HTTPError as exc:
            raise APIError("PROVIDER_ERROR", f"Failed to reach {self.name}.", 502) from exc
        if res.status_code >= 400:
            raise APIError("PROVIDER_ERROR", f"Upstream provider returned HTTP {res.status_code}.", 502)
        data = res.json()
        return (self.text(data), *read_usage(data))
