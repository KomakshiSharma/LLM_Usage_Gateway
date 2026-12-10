from app.config import settings
from app.providers.base import Provider


class AnthropicProvider(Provider):
    name = "anthropic"
    url = "https://api.anthropic.com/v1/messages"

    def api_key(self):
        return settings.anthropic_api_key

    def headers(self, key):
        return {"x-api-key": key, "anthropic-version": "2023-06-01"}

    def body(self, req):
        system = "\n".join(m.content for m in req.messages if m.role == "system")
        chat = [m.model_dump() for m in req.messages if m.role != "system"]
        body = {
            "model": req.model,
            "messages": chat or [{"role": "user", "content": system}],
            "max_tokens": req.max_tokens or 1024,
        }
        if system and chat:
            body["system"] = system
        # Newer Claude models can reject temperature, so send it only if asked for.
        if "temperature" in req.model_fields_set:
            body["temperature"] = req.temperature
        return body

    def text(self, data):
        return "".join(b.get("text", "") for b in data.get("content") or [] if b.get("type") == "text")
