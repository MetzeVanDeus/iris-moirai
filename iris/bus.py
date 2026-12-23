"""Server-sent events. Repeated signals within a moment become one, so a busy scan cannot flood the window."""
import asyncio
import json
import threading
import time

GAP = {"changed": 1.2, "progress": .5, "vectors": 2.0, "work": .5, "models": .3}


class Bus:
    def __init__(self):
        self.loop: asyncio.AbstractEventLoop | None = None
        self.clients: set[asyncio.Queue] = set()
        self.last_client = time.time()
        self.had_client = False
        self.lock = threading.Lock()
        self.due: dict[str, float] = {}

    def emit(self, event: str, data=None):
        loop = self.loop
        if loop is None or loop.is_closed():
            return
        gap = GAP.get(event, 0)
        with self.lock:
            now = time.monotonic()
            if gap and data is None:
                at = self.due.get(event, 0)
                if at > now:
                    return                       # one is already on its way
                wait = max(0, at + gap - now)
                self.due[event] = now + wait
            else:
                wait = 0
        try:
            loop.call_soon_threadsafe(loop.call_later, wait, self._send, event, data)
        except RuntimeError:
            pass

    def _send(self, event, data):
        for q in list(self.clients):
            if q.qsize() < 200:
                q.put_nowait((event, data))

    async def stream(self):
        q: asyncio.Queue = asyncio.Queue()
        self.clients.add(q)
        self.had_client = True
        try:
            yield "retry: 1500\nevent: hello\ndata: null\n\n"
            while True:
                try:
                    event, data = await asyncio.wait_for(q.get(), 20)
                    if event == "bye":
                        return
                    yield f"event: {event}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"
                except asyncio.TimeoutError:
                    yield ": still here\n\n"
        finally:
            self.clients.discard(q)
            self.last_client = time.time()
