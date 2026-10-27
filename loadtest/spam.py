"""Load test: N users join one channel over WebSocket and spam messages.

Measures send throughput and end-to-end delivery latency (send -> echo back to sender
and fan-out to every other connected member).

Usage:
    pip install httpx websockets
    python spam.py --host http://<VM_IP> --users 50 --messages 100
"""
import argparse
import asyncio
import json
import statistics
import time
import uuid

import httpx
import websockets


async def make_user(client: httpx.AsyncClient, base: str, i: int, run: str) -> dict:
    name = f"load_{run}_{i}"
    r = await client.post(f"{base}/api/auth/register",
                          json={"username": name, "password": "loadtest", "display_name": f"Bot {i}"})
    r.raise_for_status()
    return r.json()


async def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("--host", default="http://localhost:8000", help="API base URL (nginx or uvicorn)")
    p.add_argument("--users", type=int, default=20)
    p.add_argument("--messages", type=int, default=50, help="messages per user")
    p.add_argument("--rate", type=float, default=0, help="max msgs/sec per user (0 = as fast as possible)")
    a = p.parse_args()

    base = a.host.rstrip("/")
    ws_base = base.replace("http://", "ws://").replace("https://", "wss://")
    run = uuid.uuid4().hex[:6]

    async with httpx.AsyncClient(timeout=30) as client:
        print(f"Registering {a.users} users...")
        users = await asyncio.gather(*(make_user(client, base, i, run) for i in range(a.users)))
        h0 = {"authorization": f"Bearer {users[0]['token']}"}
        ch = (await client.post(f"{base}/api/channels", headers=h0,
                                json={"title": f"Load test {run}"})).json()
        await asyncio.gather(*(client.post(f"{base}/api/channels/{ch['id']}/join",
                                           headers={"authorization": f"Bearer {u['token']}"})
                               for u in users[1:]))

    total = a.users * a.messages
    expected_per_socket = total            # every member receives every message
    sent_at: dict[str, float] = {}
    latencies: list[float] = []
    received = [0] * a.users
    errors = 0
    done = asyncio.Event()

    async def bot(idx: int, user: dict, ready: asyncio.Barrier) -> None:
        nonlocal errors
        async with websockets.connect(f"{ws_base}/ws?token={user['token']}", max_size=None) as ws:
            async def reader():
                nonlocal errors
                async for raw in ws:
                    ev = json.loads(raw)
                    if ev["type"] == "message":
                        received[idx] += 1
                        key = ev["message"]["text"]
                        if ev["message"]["author_id"] == user["user"]["id"] and key in sent_at:
                            latencies.append(time.perf_counter() - sent_at[key])
                        if sum(received) >= expected_per_socket * a.users:
                            done.set()
                    elif ev["type"] == "error":
                        errors += 1
            rtask = asyncio.create_task(reader())
            await ready.wait()
            for n in range(a.messages):
                text = f"{run}:{idx}:{n}"
                sent_at[text] = time.perf_counter()
                await ws.send(json.dumps({"type": "send", "channel_id": ch["id"], "text": text}))
                if a.rate:
                    await asyncio.sleep(1 / a.rate)
            try:
                await asyncio.wait_for(done.wait(), timeout=120)
            except asyncio.TimeoutError:
                pass
            rtask.cancel()

    print(f"Connecting {a.users} sockets, sending {total} messages "
          f"({total * a.users} deliveries incl. fan-out)...")
    ready = asyncio.Barrier(a.users)
    t0 = time.perf_counter()
    await asyncio.gather(*(bot(i, u, ready) for i, u in enumerate(users)))
    elapsed = time.perf_counter() - t0

    delivered = sum(received)
    lat = sorted(latencies)
    pct = lambda q: lat[min(len(lat) - 1, int(q * len(lat)))] * 1000 if lat else float("nan")
    print("\n=== Results ===")
    print(f"messages sent      : {total}")
    print(f"deliveries         : {delivered} / {total * a.users}")
    print(f"errors             : {errors}")
    print(f"wall time          : {elapsed:.2f}s")
    print(f"throughput (in)    : {total / elapsed:.0f} msg/s")
    print(f"throughput (out)   : {delivered / elapsed:.0f} deliveries/s")
    if lat:
        print(f"latency p50/p95/p99: {pct(.5):.0f} / {pct(.95):.0f} / {pct(.99):.0f} ms "
              f"(mean {statistics.mean(lat) * 1000:.0f} ms)")


if __name__ == "__main__":
    asyncio.run(main())
