class MusicEngineError(Exception):
    """Base error for the search/stream engine."""


class NoResultsError(MusicEngineError):
    """No matching track was found for the query."""


class ExtractionError(MusicEngineError):
    """yt-dlp failed to extract track info (bad URL, region block, etc.)."""


class UpstreamStreamError(MusicEngineError):
    """The upstream audio host rejected or failed the proxied request."""


class CapacityError(MusicEngineError):
    """Server is at its configured concurrent-stream limit."""
