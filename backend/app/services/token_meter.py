def read_usage(data: dict) -> tuple[int, int]:
    """Return (input_tokens, output_tokens) as reported by either provider."""
    usage = data.get("usage") or {}
    return (
        int(usage.get("prompt_tokens") or usage.get("input_tokens") or 0),
        int(usage.get("completion_tokens") or usage.get("output_tokens") or 0),
    )
