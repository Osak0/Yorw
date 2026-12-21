"""Known API limits and explicit limits for compatible model profiles."""
from urllib.parse import urlsplit


def model_limits(config):
    official = (urlsplit(config.get('base_url','')).hostname=='api.deepseek.com'
                and config.get('model') in ('deepseek-flash','deepseek-v4-pro'))
    context = config.get('context_window')
    output = config.get('max_output_tokens')
    if official:
        # Published /models metadata for these exact IDs on the official host.
        context = min(context or 1_048_576, 1_048_576)
        output = min(output or 393_216, 393_216)
    return context, output
