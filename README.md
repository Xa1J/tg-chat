# TG Chat — Telegram-style messenger (web · desktop · mobile)

Channel list + messages, like Telegram. One React codebase runs in the browser, as a desktop app (Electron) and as an Android/iOS app (Ionic + Capacitor). The backend is FastAPI with PostgreSQL and WebSockets for realtime delivery.

![stack](https://img.shields.io/badge/backend-FastAPI-009688) ![db](https://img.shields.io/badge/db-PostgreSQL-336791) ![web](https://img.shields.io/badge/client-React%20%2B%20Ionic-61dafb) ![desktop](https://img.shields.io/badge/desktop-Electron-47848f)

## Features

- Sign up / sign in (bcrypt passwords, JWT tokens)
- Channel list sorted by latest activity, last-message preview, unread counters, search
- "Discover channels" section with channels you haven't joined; join / leave
- Create channels
- Realtime messages over a single WebSocket per client, with auto-reconnect and catch-up after reconnect
- Typing indicator ("Alice is typing…")
- Infinite scroll upward through history (cursor paging by message id)
- Optimistic sending (🕓 → ✓), REST fallback when the socket is down
- **Media:** send photos, videos, audio and any file (up to 50 MB) with an optional caption — via the 📎 button, drag-and-drop, or pasting an image. Upload progress ring, inline video/audio players, full-screen photo viewer, download cards for documents
- Message grouping, date separators, light and dark theme
- Responsive: two panes on desktop, Telegram-style single pane with back navigation on phones
- Load-test script that spams messages and reports throughput and latency

## Architecture

```
 Browser / Electron / Android / iOS   (same React + Ionic code)
            │  HTTP /api/*      WebSocket /ws
            ▼
        nginx :80  ── serves the built web client, proxies /api and /ws
            │
            ▼
     FastAPI (uvicorn) :8000  ── REST + WebSocket hub (in-memory fan-out)
            │  SQLAlchemy async / asyncpg
            ▼
       PostgreSQL 16
```

```
tg-chat/
├── backend/            FastAPI app
│   └── app/
│       ├── main.py       REST endpoints + WebSocket endpoint
│       ├── db.py         SQLAlchemy models: users, channels, memberships, messages
│       ├── auth.py       bcrypt + JWT
│       ├── realtime.py   WebSocket connection hub (fan-out to channel members)
│       ├── media.py      storing and serving uploaded files
│       └── schemas.py    Pydantic request/response models
├── client/             React + Ionic (web, Capacitor mobile) + Electron (desktop)
│   ├── src/              App, channel list, chat view, API + WebSocket client
│   ├── electron/         Electron main process
│   ├── capacitor.config.json
│   ├── Dockerfile        builds the web client and serves it with nginx
│   └── nginx.conf
├── loadtest/spam.py    message-spam load test
├── deploy/setup-vm.sh  one-shot VM setup
└── docker-compose.yml  db + backend + web
```

### Data model

| table | key columns |
|---|---|
| `users` | id, username (unique), display_name, password_hash |
| `channels` | id, title, description, owner_id |
| `memberships` | channel_id, user_id (unique pair), last_read_id |
| `messages` | id, channel_id, author_id, text, created_at, file_path, file_name, file_kind, file_size — index on `(channel_id, id)` |

Uploaded files are stored on disk (the `media` Docker volume) under random names; the database keeps only the name and metadata. Photos, videos and audio are shown inline; every other file type (including HTML and SVG) is always served as a download with `Content-Security-Policy: sandbox`, so an uploaded file can't run scripts in the chat.

Unread count = messages in the channel with `id > last_read_id`. History paging uses `?before=<id>` (keyset pagination), which stays fast at millions of rows, unlike `OFFSET`.

## Run on a virtual machine (for the demo)

On a fresh Ubuntu VM with ports 80 and 8000 open:

```bash
git clone https://github.com/<you>/tg-chat.git && cd tg-chat
cp .env.example .env          # set DB_PASSWORD and JWT_SECRET
docker compose up -d --build
```

Open `http://<VM_IP>/`. API docs (Swagger) are at `http://<VM_IP>:8000/docs`.
Or run `deploy/setup-vm.sh <repo-url>` to install Docker and do all of the above.

## Run locally for development

**Backend** (Python 3.11+, PostgreSQL running locally):

```bash
createuser chat -P            # password: chat
createdb chat -O chat
cd backend
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```

Tables are created automatically on startup. Set `DATABASE_URL` to point elsewhere.

**Web client** (Node 20+):

```bash
cd client
npm install
npm run dev                   # http://localhost:5173 (proxies /api and /ws to :8000)
```

**Desktop (Electron):**

```bash
npm run electron:dev          # dev window pointed at the Vite server
npm run electron:build        # installer in client/release/ (AppImage / exe / dmg)
```

In the packaged desktop app, set the server address on the sign-in screen ("Server: …"), for example `http://<VM_IP>`.

**Mobile (Ionic + Capacitor):**

```bash
npx cap add android           # once (needs Android Studio)
npm run android               # builds, syncs and opens Android Studio → Run
npx cap add ios && npm run ios   # macOS + Xcode
```

On the phone, set the server address on the sign-in screen to `http://<VM_IP>`. Plain HTTP is allowed in `capacitor.config.json` for the demo; switch to HTTPS for anything real. For a quick check without building an app, open `http://<VM_IP>/` in the phone's browser.

## API

| method | path | description |
|---|---|---|
| POST | `/api/auth/register` | `{username, password, display_name?}` → `{token, user}` |
| POST | `/api/auth/login` | `{username, password}` → `{token, user}` |
| GET | `/api/me` | current user |
| GET | `/api/channels?q=` | all channels: joined first, by last activity; with unread + last message |
| POST | `/api/channels` | create `{title, description}` |
| POST | `/api/channels/{id}/join` · `/leave` | membership |
| GET | `/api/channels/{id}/messages?before=&limit=` | history, oldest → newest |
| POST | `/api/channels/{id}/messages` | send `{text}` (REST fallback) |
| POST | `/api/channels/{id}/media` | send a file: `multipart/form-data` with `file` and optional `text` (caption) |
| GET | `/api/media/{name}?name=` | download / stream an uploaded file (supports Range for video seeking) |
| POST | `/api/channels/{id}/read?message_id=` | mark as read |
| GET | `/api/health` | status + number of online users |

All endpoints except auth and health need `Authorization: Bearer <token>`.

### WebSocket `/ws?token=<jwt>`

```jsonc
// client → server
{"type": "send", "channel_id": 1, "text": "hi", "client_id": "abc"}
{"type": "typing", "channel_id": 1}
{"type": "ping"}

// server → client
{"type": "message", "message": {"id": 42, "channel_id": 1, "author_id": 7, "author_name": "Alice", "text": "hi", "created_at": "…",
                                "attachment": null}}   // or {"url": "/api/media/…jpg", "name": "photo.jpg", "kind": "image", "size": 20480}
{"type": "ack", "client_id": "abc", "id": 42}
{"type": "typing", "channel_id": 1, "user_id": 7, "name": "Alice"}
{"type": "error", "detail": "Not a member"}
```

## Load test

```bash
pip install httpx websockets
python loadtest/spam.py --host http://<VM_IP> --users 50 --messages 200
python loadtest/spam.py --host http://<VM_IP> --users 100 --messages 100 --rate 5   # 5 msg/s per user
```

The script registers N bot users, puts them all in one new channel, opens N WebSockets, sends messages from every bot at once and checks that every member received every message. Every message fans out to all N members, so 50 users × 200 messages = 10,000 messages and 500,000 deliveries.

Local result (laptop-class CPU, single uvicorn worker, Postgres on the same machine):

```
messages sent      : 1000         (20 users × 50)
deliveries         : 20000 / 20000
errors             : 0
throughput (in)    : 693 msg/s
throughput (out)   : 13864 deliveries/s
latency p50/p95/p99: 740 / 1314 / 1371 ms
```

Latency here is mostly queuing: all 1,000 messages are fired in the same instant. A steadier run, `--users 50 --messages 40 --rate 5` (250 msg/s offered, 100,000 deliveries), gave 0 errors and p50/p95/p99 latency of 170 / 266 / 304 ms. Each message is one `INSERT` + commit and is fanned out to every member, so throughput is bounded by Postgres commits and by the single process doing the fan-out.

**Next steps for higher load** (good material for the next lessons):
- Several uvicorn workers or servers, with fan-out through Redis pub/sub or Postgres `LISTEN/NOTIFY` instead of the in-memory hub
- Batch inserts (collect messages for ~10 ms, write them in one transaction)
- Put PgBouncer in front of Postgres
- Partition `messages` by channel or by time

## Git branches

| branch | purpose |
|---|---|
| `main` | stable, deployed to the VM |
| `develop` | integration branch |
| `feature/backend` | FastAPI + PostgreSQL + WebSocket |
| `feature/web-client` | React + Ionic UI |
| `feature/desktop-electron` | Electron shell and packaging |
| `feature/mobile-capacitor` | Capacitor config for Android/iOS |
| `feature/deploy-loadtest` | Docker, nginx, VM script, load test |

Flow: `feature/*` → `develop` → `main`.

## Roadmap

- [ ] User profile (avatar, bio, last seen) — `users` table already has room for it
- [ ] Vector database: embeddings of messages in PostgreSQL with `pgvector` for semantic search ("find messages about deadlines")
- [ ] ElasticSearch for full-text message search
- [ ] Direct messages and private channels
- [x] Media / file attachments
- [ ] Image thumbnails and video previews generated on the server (smaller downloads on phones)
- [ ] Push notifications (Capacitor Push + FCM)
- [ ] HTTPS (Caddy or certbot in front of nginx)
