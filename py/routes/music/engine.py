import asyncio
import logging
import re
from concurrent.futures import ThreadPoolExecutor
from typing import Optional
from urllib.parse import quote

import httpx
import yt_dlp
from fastapi.responses import StreamingResponse

from .cache import SingleFlightTTLCache
from .config import get_settings
from .exceptions import CapacityError, ExtractionError, NoResultsError, UpstreamStreamError
from .ranking import pick_best, score_candidate

logger = logging.getLogger("music_engine")
settings = get_settings()

_YOUTUBE_URL_RE = re.compile(r"(https?://)?(www\.|m\.)?(youtube\.com|youtu\.be|music\.youtube\.com)/")

_SEARCH_FORMAT = "bestaudio[acodec=opus]/bestaudio[ext=m4a]/bestaudio/best"
_STREAM_FORMAT = (
    "bestaudio[acodec=opus][abr>=160]/bestaudio[acodec=opus]/"
    "bestaudio[ext=m4a]/bestaudio/best"
)

_executor = ThreadPoolExecutor(
    max_workers=settings.extraction_thread_pool_size,
    thread_name_prefix="ytdlp",
)
_extraction_semaphore = asyncio.Semaphore(settings.max_concurrent_extractions)
_stream_semaphore = asyncio.Semaphore(settings.max_concurrent_streams)
_search_cache = SingleFlightTTLCache(settings.search_cache_maxsize, settings.search_cache_ttl_s)

_http_client: Optional[httpx.AsyncClient] = None


def is_youtube_url(text: str) -> bool:
    return _YOUTUBE_URL_RE.search(text) is not None


def _base_ydl_opts(format_selector: str) -> dict:
    return {
        "format": format_selector,
        "quiet": True,
        "no_warnings": True,
        "noplaylist": True,
        "socket_timeout": settings.extraction_timeout_s,
        "js_runtimes": {"node": {"path": settings.node_path}},
        "extractor_args": {
            "youtube": {"js_runtimes": {"node": {"path": settings.node_path}}}
        },
    }


async def startup() -> None:
    global _http_client
    _http_client = httpx.AsyncClient(
        timeout=httpx.Timeout(
            connect=settings.upstream_connect_timeout_s,
            read=settings.upstream_read_timeout_s,
            write=settings.upstream_read_timeout_s,
            pool=settings.upstream_connect_timeout_s,
        ),
        limits=httpx.Limits(
            max_connections=settings.max_concurrent_streams * 2,
            max_keepalive_connections=settings.max_concurrent_streams,
        ),
        follow_redirects=True,
    )
    logger.info(
        "music_engine started (max_streams=%d, max_extractions=%d, thread_pool=%d)",
        settings.max_concurrent_streams,
        settings.max_concurrent_extractions,
        settings.extraction_thread_pool_size,
    )


async def shutdown() -> None:
    global _http_client
    _executor.shutdown(wait=True, cancel_futures=True)
    if _http_client is not None:
        await _http_client.aclose()
    logger.info("music_engine shut down cleanly")


def cache_stats() -> dict:
    return _search_cache.stats()


def _extract_blocking(extract_query: str, format_selector: str) -> dict:
    ydl_opts = _base_ydl_opts(format_selector)
    try:
        with yt_dlp.YoutubeDL(ydl_opts) as ydl:
            info = ydl.extract_info(extract_query, download=False)
    except yt_dlp.utils.DownloadError as exc:
        raise ExtractionError(str(exc)) from exc

    if not info:
        raise NoResultsError(extract_query)
    return info


async def _extract(query: str, format_selector: str, pool_size: int = 1) -> dict:
    extract_query = query if is_youtube_url(query) else f"ytsearch{pool_size}:{query}"

    last_exc: Optional[ExtractionError] = None
    for attempt in range(settings.max_retries + 1):
        async with _extraction_semaphore:
            loop = asyncio.get_running_loop()
            try:
                return await asyncio.wait_for(
                    loop.run_in_executor(_executor, _extract_blocking, extract_query, format_selector),
                    timeout=settings.extraction_timeout_s + 5,
                )
            except asyncio.TimeoutError:
                last_exc = ExtractionError(f"extraction timed out for query={query!r}")
            except ExtractionError as exc:
                last_exc = exc

        if attempt < settings.max_retries:
            backoff = settings.retry_backoff_base_s * (2 ** attempt)
            logger.warning(
                "extraction attempt %d/%d failed for %r (%s) — retrying in %.1fs",
                attempt + 1, settings.max_retries + 1, query, last_exc, backoff,
            )
            await asyncio.sleep(backoff)

    assert last_exc is not None
    raise last_exc


def _to_metadata(entry: dict) -> dict:
    return {
        "id": entry.get("id"),
        "title": entry.get("title"),
        "duration": entry.get("duration") or 0,
        "thumbnail": entry.get("thumbnail"),
        "uploader": entry.get("uploader"),
        "web_url": entry.get("webpage_url"),
        "source": "youtube",
    }


def _pick_audio_url(entry: dict) -> Optional[str]:
    if entry.get("url"):
        return entry["url"]
    formats = [f for f in (entry.get("formats") or []) if f.get("acodec") == "opus" and f.get("url")]
    if formats:
        return max(formats, key=lambda f: f.get("abr") or 0)["url"]
    return None


def _content_disposition(title: str) -> str:
    ascii_fallback = title.encode("ascii", "ignore").decode("ascii").replace('"', "").strip()
    ascii_fallback = ascii_fallback or "audio"
    utf8_name = quote(title.replace("\r", "").replace("\n", ""))
    return f'inline; filename="{ascii_fallback}.webm"; filename*=UTF-8\'\'{utf8_name}.webm'


def _score_or_zero(query: str, entry: dict) -> float:
    try:
        return score_candidate(query, entry)
    except Exception:
        return 0.0


async def search(query: str, limit: int = 1) -> list[dict]:
    limit = max(1, min(limit, settings.search_candidate_pool))
    cache_key = f"search:{limit}:{query.strip().lower()}"

    async def factory() -> list[dict]:
        pool_size = 1 if is_youtube_url(query) else settings.search_candidate_pool
        info = await _extract(query, _SEARCH_FORMAT, pool_size=pool_size)
        entries = [e for e in (info.get("entries") or [info]) if e]
        if not entries:
            raise NoResultsError(query)
        if len(entries) > 1:
            entries.sort(key=lambda e: -_score_or_zero(query, e))
        return [_to_metadata(e) for e in entries[:limit]]

    return await _search_cache.get_or_set(cache_key, factory)


async def get_playable(query: str) -> dict:
    pool_size = 1 if is_youtube_url(query) else settings.search_candidate_pool
    info = await _extract(query, _STREAM_FORMAT, pool_size=pool_size)
    entries = [e for e in (info.get("entries") or [info]) if e]
    if not entries:
        raise NoResultsError(query)

    entry = pick_best(query, entries) if len(entries) > 1 else entries[0]
    audio_url = _pick_audio_url(entry)
    if not audio_url:
        raise ExtractionError("no playable audio format found")

    return {"entry": entry, "audio_url": audio_url}


async def stream(query: str, range_header: Optional[str] = None) -> StreamingResponse:
    playable = await get_playable(query)
    entry = playable["entry"]
    audio_url = playable["audio_url"]
    title = (entry.get("title") or "audio").replace("/", "_")

    try:
        await asyncio.wait_for(_stream_semaphore.acquire(), timeout=settings.stream_queue_timeout_s)
    except asyncio.TimeoutError as exc:
        raise CapacityError("server is at max concurrent streams, try again shortly") from exc

    upstream_headers = {"User-Agent": "Mozilla/5.0", "Referer": "https://youtube.com/"}
    if range_header:
        upstream_headers["Range"] = range_header

    assert _http_client is not None
    req = _http_client.build_request("GET", audio_url, headers=upstream_headers)
    try:
        upstream = await _http_client.send(req, stream=True)
    except httpx.HTTPError as exc:
        _stream_semaphore.release()
        raise UpstreamStreamError(str(exc)) from exc

    if upstream.status_code >= 400:
        await upstream.aclose()
        _stream_semaphore.release()
        raise UpstreamStreamError(f"upstream returned HTTP {upstream.status_code}")

    async def generate():
        try:
            async for chunk in upstream.aiter_bytes(chunk_size=settings.stream_chunk_size):
                if chunk:
                    yield chunk
        except httpx.HTTPError as exc:
            logger.warning("stream interrupted for %r: %s", query, exc)
        finally:
            await upstream.aclose()
            _stream_semaphore.release()

    passthrough_headers = {
        "Content-Disposition": _content_disposition(title),
        "Cache-Control": "no-cache",
        "Connection": "keep-alive",
        "Accept-Ranges": "bytes",
        "X-Track-Id": str(entry.get("id") or ""),
    }
    for h in ("Content-Length", "Content-Range"):
        if h in upstream.headers:
            passthrough_headers[h] = upstream.headers[h]

    return StreamingResponse(
        generate(),
        status_code=upstream.status_code,
        media_type="audio/webm",
        headers=passthrough_headers,
    )
