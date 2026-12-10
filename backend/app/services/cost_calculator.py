from app.core.errors import APIError

# USD per 1,000 tokens: (input, output). Check provider price pages regularly.
PRICES = {
    "gpt-4o": (0.0025, 0.01),
    "gpt-4o-mini": (0.00015, 0.0006),
    "claude-sonnet-5-5": (0.002, 0.01),
    "claude-haiku-5-5": (0.0001, 0.0005),
}


def price_key(model: str) -> str:
    # Longest name first, so "gpt-4o-mini-2024..." does not match "gpt-4o".
    for key in sorted(PRICES, key=len, reverse=True):
        if model == key or model.startswith(f"{key}-"):
            return key
    raise APIError("VALIDATION_ERROR", f"No price configured for model '{model}'.", 400)


def calculate_cost(model: str, input_tokens: int, output_tokens: int) -> float:
    key = price_key(model)
    in_rate, out_rate = PRICES[key]
    if key == "claude-haiku-5-5" and input_tokens > 100_000:  # higher price tier
        in_rate, out_rate = 0.0005, 0.0025
    return round(input_tokens / 1000 * in_rate + output_tokens / 1000 * out_rate, 6)
