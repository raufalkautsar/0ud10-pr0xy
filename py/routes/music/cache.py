import asyncio
import time
from typing import Any, Awaitable, Callable


class SingleFlightTTLCache:
    def __init__(self, maxsize: int, ttl_s: int):
        self._maxsize = maxsize
        self._ttl_s = ttl_s
        self._store: dict[str, tuple[float, Any]] = {}
        self._inflight: dict[str, asyncio.Future] = {}
        self._lock = asyncio.Lock()

    async def get_or_set(self, key: str, factory: Callable[[], Awaitable[Any]]) -> Any:
        now = time.monotonic()

        async with self._lock:
            cached = self._store.get(key)
            if cached and cached[0] > now:
                return cached[1]

            inflight = self._inflight.get(key)
            is_owner = inflight is None
            if is_owner:
                inflight = asyncio.get_running_loop().create_future()
                self._inflight[key] = inflight

        if not is_owner:
            return await inflight

        try:
            value = await factory()
        except Exception as exc:
            inflight.set_exception(exc)
            async with self._lock:
                self._inflight.pop(key, None)
            raise

        async with self._lock:
            self._evict_if_full()
            self._store[key] = (now + self._ttl_s, value)
            self._inflight.pop(key, None)
        inflight.set_result(value)
        return value

    def _evict_if_full(self) -> None:
        if len(self._store) < self._maxsize:
            return
        oldest_key = min(self._store, key=lambda k: self._store[k][0])
        self._store.pop(oldest_key, None)

    def stats(self) -> dict:
        return {"size": len(self._store), "inflight": len(self._inflight)}
