"""WebSocket connection registry.

Each connected client opens ONE socket (/ws?token=...). Events for a channel are
pushed to every connected member of that channel.

Single-process by design (run uvicorn with 1 worker). To scale to several
workers/servers, replace `broadcast` with Redis pub/sub or Postgres LISTEN/NOTIFY.
"""
import asyncio
import json
from collections import defaultdict

from fastapi import WebSocket


class Hub:
    def __init__(self) -> None:
        self.sockets: dict[int, set[WebSocket]] = defaultdict(set)   # user_id -> sockets
        self.members: dict[int, set[int]] = defaultdict(set)         # channel_id -> user_ids

    def connect(self, user_id: int, ws: WebSocket, channel_ids: list[int]) -> None:
        self.sockets[user_id].add(ws)
        for cid in channel_ids:
            self.members[cid].add(user_id)

    def disconnect(self, user_id: int, ws: WebSocket) -> None:
        self.sockets[user_id].discard(ws)
        if not self.sockets[user_id]:
            del self.sockets[user_id]

    def join(self, channel_id: int, user_id: int) -> None:
        self.members[channel_id].add(user_id)

    def leave(self, channel_id: int, user_id: int) -> None:
        self.members[channel_id].discard(user_id)

    @property
    def online(self) -> int:
        return len(self.sockets)

    async def broadcast(self, channel_id: int, event: dict) -> None:
        payload = json.dumps(event, default=str)
        targets = [ws for uid in list(self.members.get(channel_id, ()))
                   for ws in list(self.sockets.get(uid, ()))]
        if targets:
            await asyncio.gather(*(self._send(ws, payload) for ws in targets))

    async def send_to_users(self, user_ids: set[int], event: dict) -> None:
        """Send once to each listed user that is online (e.g. a profile change)."""
        payload = json.dumps(event, default=str)
        targets = [ws for uid in user_ids for ws in list(self.sockets.get(uid, ()))]
        if targets:
            await asyncio.gather(*(self._send(ws, payload) for ws in targets))

    async def _send(self, ws: WebSocket, payload: str) -> None:
        try:
            await asyncio.wait_for(ws.send_text(payload), timeout=5)
        except Exception:
            pass  # dead socket; its own handler will clean up


hub = Hub()
