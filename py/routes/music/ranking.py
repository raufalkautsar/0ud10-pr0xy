import difflib
import math
import re

_PENALTY_KEYWORDS = (
    "reaction", "cover", "live", "8d audio", "sped up", "nightcore", "karaoke",
)
_BONUS_KEYWORDS = ("official audio", "official video", "official music video")


def _normalize(text: str) -> str:
    text = text.lower()
    text = re.sub(r"[\(\[].*?[\)\]]", " ", text)
    text = re.sub(r"[^a-z0-9\s]", " ", text)
    return re.sub(r"\s+", " ", text).strip()


def score_candidate(query: str, entry: dict) -> float:
    title = entry.get("title") or ""
    uploader = entry.get("uploader") or entry.get("channel") or ""
    view_count = entry.get("view_count") or 0
    duration = entry.get("duration") or 0

    similarity = difflib.SequenceMatcher(None, _normalize(query), _normalize(title)).ratio()
    score = similarity * 10

    if uploader.endswith(" - Topic"):
        score += 3.0

    lowered_title = title.lower()
    lowered_query = query.lower()
    if any(k in lowered_title for k in _BONUS_KEYWORDS):
        score += 1.5
    if any(k in lowered_title for k in _PENALTY_KEYWORDS) and not any(
        k in lowered_query for k in _PENALTY_KEYWORDS
    ):
        score -= 2.5

    if view_count:
        score += min(math.log10(view_count + 1) * 0.3, 2.0)

    if duration and not any(w in lowered_query for w in ("mix", "album", "full", "playlist")):
        if duration < 45 or duration > 900:
            score -= 2.0

    return score


def pick_best(query: str, entries: list[dict]) -> dict:
    if not entries:
        raise ValueError("empty candidate list")
    return max(entries, key=lambda e: score_candidate(query, e))
