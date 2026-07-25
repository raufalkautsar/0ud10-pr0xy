import os
from dataclasses import dataclass, field
from functools import lru_cache


def _env_int(key: str, default: int) -> int:
    try:
        return int(os.getenv(key, default))
    except (TypeError, ValueError):
        return default


def _env_float(key: str, default: float) -> float:
    try:
        return float(os.getenv(key, default))
    except (TypeError, ValueError):
        return default


def _env_list(key: str, default: list[str]) -> list[str]:
    raw = os.getenv(key)
    if not raw:
        return default
    return [item.strip() for item in raw.split(",") if item.strip()]


@dataclass(frozen=True)
class Settings:
    node_path: str = os.getenv("NODE_PATH", "/usr/bin/node")
    log_level: str = os.getenv("LOG_LEVEL", "INFO")
    cors_origins: list[str] = field(default_factory=lambda: _env_list("CORS_ORIGINS", ["*"]))

    max_concurrent_extractions: int = _env_int("MAX_CONCURRENT_EXTRACTIONS", 8)
    max_concurrent_streams: int = _env_int("MAX_CONCURRENT_STREAMS", 20)
    extraction_thread_pool_size: int = _env_int("EXTRACTION_THREAD_POOL_SIZE", 12)
    stream_chunk_size: int = _env_int("STREAM_CHUNK_SIZE", 65536)

    extraction_timeout_s: float = _env_float("EXTRACTION_TIMEOUT_S", 25.0)
    upstream_connect_timeout_s: float = _env_float("UPSTREAM_CONNECT_TIMEOUT_S", 10.0)
    upstream_read_timeout_s: float = _env_float("UPSTREAM_READ_TIMEOUT_S", 30.0)
    stream_queue_timeout_s: float = _env_float("STREAM_QUEUE_TIMEOUT_S", 2.0)

    max_retries: int = _env_int("MAX_RETRIES", 2)
    retry_backoff_base_s: float = _env_float("RETRY_BACKOFF_BASE_S", 1.0)

    search_cache_ttl_s: int = _env_int("SEARCH_CACHE_TTL_S", 600)
    search_cache_maxsize: int = _env_int("SEARCH_CACHE_MAXSIZE", 2000)

    search_candidate_pool: int = _env_int("SEARCH_CANDIDATE_POOL", 5)

    rate_limit_search: str = os.getenv("RATE_LIMIT_SEARCH", "30/minute")
    rate_limit_stream: str = os.getenv("RATE_LIMIT_STREAM", "10/minute")

@lru_cache
def get_settings() -> Settings:
    return Settings()
