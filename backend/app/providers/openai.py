from app.config import settings
from app.providers.base import Provider


class OpenAIProvider(Provider):
    name = "openai"
    url = "https://api.openai.com/v1/chat/completions"

    def api_key(self):
        return settings.openai_api_key

    def headers(self, key):
        return {"Authorization": f"Bearer {key}"}

    def body(self, req):
        body = {
            "model": req.model,
            "messages": [m.model_dump() for m in req.messages],
            "temperature": req.temperature,
        }
        if req.max_tokens:
            body["max_completion_tokens"] = req.max_tokens
        return body

    def text(self, data):
        choices = data.get("choices") or [{}]
        return choices[0].get("message", {}).get("content") or ""
