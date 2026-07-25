from pydantic import BaseModel


class TrackMetadata(BaseModel):
    id: str | None = None
    title: str | None = None
    duration: int = 0
    thumbnail: str | None = None
    uploader: str | None = None
    web_url: str | None = None
    source: str = "youtube"


class SearchResponse(BaseModel):
    query: str
    results: list[TrackMetadata]


class ErrorResponse(BaseModel):
    error: str
    detail: str
