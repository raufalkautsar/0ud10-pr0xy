import logging

from fastapi import APIRouter, Query, Request
from fastapi.responses import JSONResponse
from slowapi import Limiter
from slowapi.util import get_remote_address

from . import engine
from .config import get_settings
from .exceptions import CapacityError, ExtractionError, NoResultsError, UpstreamStreamError
from .schemas import ErrorResponse, SearchResponse, TrackMetadata

logger = logging.getLogger("music_routes")
settings = get_settings()

router = APIRouter()
limiter = Limiter(key_func=get_remote_address)


@router.get("/health")
async def health():
    return {"status": "ok", "cache": engine.cache_stats()}


@router.get(
    "/search",
    response_model=SearchResponse,
    responses={404: {"model": ErrorResponse}, 502: {"model": ErrorResponse}},
)
@limiter.limit(settings.rate_limit_search)
async def search(
    request: Request,
    q: str = Query(..., min_length=1, max_length=200),
    limit: int = Query(1, ge=1, le=5, description="How many ranked candidates to return"),
):
    try:
        results = await engine.search(q, limit=limit)
        return SearchResponse(query=q, results=[TrackMetadata(**r) for r in results])
    except NoResultsError:
        return JSONResponse(
            status_code=404,
            content=ErrorResponse(error="not_found", detail=f"no results for {q!r}").model_dump(),
        )
    except ExtractionError as exc:
        logger.warning("search extraction failed for %r: %s", q, exc)
        return JSONResponse(
            status_code=502,
            content=ErrorResponse(error="extraction_failed", detail=str(exc)).model_dump(),
        )


@router.get(
    "/stream",
    responses={
        404: {"model": ErrorResponse},
        502: {"model": ErrorResponse},
        503: {"model": ErrorResponse},
    },
)
@limiter.limit(settings.rate_limit_stream)
async def stream(request: Request, q: str = Query(..., min_length=1, max_length=200)):
    try:
        return await engine.stream(q, range_header=request.headers.get("range"))
    except NoResultsError:
        return JSONResponse(
            status_code=404,
            content=ErrorResponse(error="not_found", detail=f"no results for {q!r}").model_dump(),
        )
    except CapacityError as exc:
        return JSONResponse(
            status_code=503,
            headers={"Retry-After": "3"},
            content=ErrorResponse(error="at_capacity", detail=str(exc)).model_dump(),
        )
    except (ExtractionError, UpstreamStreamError) as exc:
        logger.warning("stream failed for %r: %s", q, exc)
        return JSONResponse(
            status_code=502,
            content=ErrorResponse(error="stream_failed", detail=str(exc)).model_dump(),
        )
