# TG Chat — мессенджер в стиле Telegram

**Студент:** Чипулу Джеймс
**Группа:** 861-M71
**Задание 1:** чат для браузера, мобильных устройств и компьютера (список каналов + сообщения, как в Telegram)

---

A Telegram-style messenger: a list of channels on the left, messages on the right. One React + Ionic codebase runs **in the browser**, as a **desktop app** (Electron) and as an **iPhone / Android app** (Capacitor). The backend is **FastAPI** with **PostgreSQL**, and messages are delivered in real time over **WebSockets**.

![Backend](https://img.shields.io/badge/backend-FastAPI-009688) ![Database](https://img.shields.io/badge/database-PostgreSQL-336791) ![Frontend](https://img.shields.io/badge/frontend-React%20%2B%20Ionic-61dafb) ![Desktop](https://img.shields.io/badge/desktop-Electron-47848f) ![Mobile](https://img.shields.io/badge/mobile-Capacitor-119eff) ![Docker](https://img.shields.io/badge/deploy-Docker-2496ed)

## Tech stack

### Frontend

| | Technology | What it does here |
|---|---|---|
| UI | **React 18** + **TypeScript 5** | All screens: sign-in, channel list, chat, profile |
| Mobile UI kit | **Ionic React 8** | App shell and mobile behaviour (safe areas, back navigation) |
| Build tool | **Vite 5** | Dev server with hot reload; production build |
| Desktop app | **Electron 32** + **electron-builder 25** | Packages the web app as a Mac `.dmg` (also Windows / Linux) |
| Mobile app | **Capacitor 6** | Wraps the web app as a native iOS (Xcode) and Android app |
| Realtime | Browser **WebSocket API** | One socket per client, auto-reconnect with back-off |
| Styling | Plain **CSS** with variables | Telegram-like look, automatic light / dark theme |

### Backend

| | Technology | What it does here |
|---|---|---|
| Language | **Python 3.12** | |
| Web framework | **FastAPI** | REST API, WebSocket endpoint, automatic Swagger docs at `/docs` |
| Server | **Uvicorn** (ASGI) | Runs the async app |
| ORM | **SQLAlchemy 2** (async) + **asyncpg** | Database access without blocking |
| Validation | **Pydantic 2** | Request and response models |
| Auth | **bcrypt** (password hashing) + **PyJWT** (tokens) | Sign-up / sign-in, `Authorization: Bearer` tokens |
| Uploads | **python-multipart** | Photos, videos and files in messages |
| Images | **Pillow** | Profile pictures: crop, resize, strip location data |

### Database and infrastructure

| | Technology | What it does here |
|---|---|---|
| Database | **PostgreSQL 16** | Users, channels, memberships, messages, reactions |
| Containers | **Docker** + **Docker Compose** | One command starts database + backend + web |
| Web server | **nginx** | Serves the built web app, proxies `/api` and `/ws` to the backend |
| Load testing | Python **httpx** + **websockets** | `loadtest/spam.py` floods a channel and measures delivery |
| Tools | Git / GitHub, VS Code, Xcode | |

## Features

**Chats**
- Sign up / sign in
- Channel list sorted by latest activity, with last-message preview, unread counters and search
- "Discover channels": browse, join and leave channels; create your own
- Real-time messages, typing indicator ("Alice is typing…"), automatic reconnect
- Endless scroll back through history

**Telegram-style messages**
- **Replies** with a quote of the original; tap the quote to jump to it
- **Edit and delete** your messages for everyone, with an "edited" label (channel owners can delete any message). Tip: **↑** in an empty message box edits your last message
- **Reactions** 👍 ❤️ 😂 😮 😢 🔥 👏 🎉, one per person
- **Read receipts:** ✓ sent, ✓✓ read
- Message menu: **right-click** on a computer, **long-press** on a phone; double-click to reply

**Media**
- Send **photos, videos, audio and any file** (up to 50 MB) with a caption, using 📎, drag-and-drop or paste
- Upload progress, built-in video / audio players, full-screen photo viewer

**Profiles**
- **Profile picture**: upload, change or remove it. Shown next to your messages and updated live for everyone
- Change your **display name**; tap anyone's photo or name to see their profile

**Everywhere**
- Same app in the browser, on Mac (Electron) and on iPhone (Capacitor)
- Responsive layout: two panes on a computer, one pane with back navigation on a phone
- Light and dark theme

## Architecture

```
  Browser      Mac app (Electron)      iPhone / Android app (Capacitor)
     └────────────────┬────────────────────────┘   same React + Ionic code
                      │  HTTP /api/*    WebSocket /ws
                      ▼
            nginx :80  — serves the web app, proxies /api and /ws
                      │
                      ▼
   FastAPI + Uvicorn :8000  — REST API + WebSocket hub (live fan-out)
                      │  SQLAlchemy (async) / asyncpg
                      ▼
               PostgreSQL 16        + media volume (photos, files)
```

```
tg-chat/
├── backend/                 FastAPI app (Python)
│   ├── app/
│   │   ├── main.py            REST + WebSocket endpoints
│   │   ├── db.py              database models
│   │   ├── schemas.py         request / response models
│   │   ├── auth.py            bcrypt + JWT
│   │   ├── realtime.py        WebSocket hub (who is online, fan-out)
│   │   ├── media.py           storing and serving uploaded files
│   │   └── avatars.py         profile pictures (Pillow)
│   ├── requirements.txt
│   └── Dockerfile
├── client/                  React + Ionic app (TypeScript)
│   ├── src/
│   │   ├── App.tsx            layout, live updates, user cache
│   │   ├── api.ts             REST + WebSocket client
│   │   ├── components/        ChannelList, ChatView, MessageMenu, Media, Profile, Avatar
│   │   └── pages/Login.tsx
│   ├── electron/main.cjs      desktop app
│   ├── scripts/               iPhone project setup, Mac app signing
│   ├── assets/ build/         app icons and launch screen
│   ├── capacitor.config.json  mobile app settings
│   ├── nginx.conf
│   └── Dockerfile
├── loadtest/spam.py         load test
├── deploy/setup-vm.sh       one-shot setup for a Linux server
└── docker-compose.yml       database + backend + web
```

### Data model

| Table | Main columns |
|---|---|
| `users` | id, username (unique), display_name, password_hash, avatar_path |
| `channels` | id, title, description, owner_id |
| `memberships` | channel_id, user_id (unique pair), last_read_id |
| `messages` | id, channel_id, author_id, text, created_at, file_path, file_name, file_kind, file_size, reply_to_id, edited_at; index on `(channel_id, id)` |
| `reactions` | message_id, user_id (unique pair), emoji |

- **Unread count** = messages with `id > last_read_id`. **✓✓** = another member's `last_read_id` has reached the message.
- **History paging** uses `?before=<id>` (keyset pagination), which stays fast with millions of rows.
- **Files** are stored on disk under random names. Photos, video and audio are shown inline; anything else (HTML, SVG, …) is always downloaded and served with `Content-Security-Policy: sandbox`, so an uploaded file can't run code in the chat.
- **Profile pictures** are re-encoded by Pillow as 512×512 JPEGs: small, safe, and without the photo's GPS data.
- New columns are added to an existing database automatically on startup, so upgrading keeps all messages.

## How to run

### With Docker (the whole system)

Requirements: Docker Desktop.

```bash
git clone https://github.com/<your-username>/tg-chat.git
cd tg-chat
cp .env.example .env          # set DB_PASSWORD and JWT_SECRET
docker compose up -d --build
```

- Chat: **http://localhost** (or http://localhost:8080 if you set `WEB_PORT=8080` in `.env`, needed on Macs where port 80 is busy)
- API documentation (Swagger): **http://localhost:8000/docs**
- From a phone or another computer on the same Wi-Fi: `http://<computer IP>:8080` (on a Mac, `ipconfig getifaddr en0` shows the IP)

On a Linux server, `deploy/setup-vm.sh <repo-url>` installs Docker and does all of the above.

### For development

**Backend** (Python 3.11+, PostgreSQL running locally):

```bash
createuser chat -P            # password: chat
createdb chat -O chat
cd backend
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```

**Web app** (Node.js 20+):

```bash
cd client
npm install
npm run dev                   # http://localhost:5173, talks to the backend on :8000
```

### Mac app (Electron)

```bash
cd client
npm install
npm run mac                   # → client/release/TG Chat-1.0.0-arm64.dmg
```

Open the `.dmg` and drag **TG Chat** to Applications. With Docker running on the same Mac it connects to `http://localhost:8000` automatically; another server's address can be entered on the sign-in screen.

### iPhone app (Capacitor + Xcode)

Requirements: a Mac with Xcode and an Apple ID (no paid developer account needed).

```bash
cd client
npm run iphone                # builds the app, prepares the Xcode project, opens Xcode
```

In Xcode, choose an **iPhone simulator** (or a connected iPhone, with your Apple ID as Team under *Signing & Capabilities*) and press **▶**. On the sign-in screen, enter the server: `http://localhost:8080` in the simulator, or `http://<Mac IP>:8080` on a real phone.

After changing the chat code: `npx vite build && npx cap sync ios`, then ▶ again.

**Android:** `npx cap add android && npm run android` (needs Android Studio).

## API

All endpoints except sign-up, sign-in, health and media files need `Authorization: Bearer <token>`. Full interactive docs: `/docs`.

| Method | Path | Description |
|---|---|---|
| POST | `/api/auth/register` | `{username, password, display_name?}` → `{token, user}` |
| POST | `/api/auth/login` | `{username, password}` → `{token, user}` |
| GET | `/api/me` | current user |
| PATCH | `/api/me` | change display name `{display_name}` |
| POST | `/api/me/avatar` | upload profile picture (`multipart/form-data`, field `file`) |
| DELETE | `/api/me/avatar` | remove profile picture |
| GET | `/api/users?ids=1,2,3` | names and profile pictures of users |
| GET | `/api/channels?q=` | channels: joined first, by last activity, with unread count and last message |
| POST | `/api/channels` | create `{title, description}` |
| POST | `/api/channels/{id}/join` · `/leave` | membership |
| GET | `/api/channels/{id}/messages?before=&limit=` | history, oldest → newest |
| POST | `/api/channels/{id}/messages` | send `{text, reply_to?}` (REST fallback; normally sent over WebSocket) |
| POST | `/api/channels/{id}/media` | send a file: `file`, optional `text` (caption) and `reply_to` |
| PATCH | `/api/channels/{id}/messages/{mid}` | edit your message `{text}` |
| DELETE | `/api/channels/{id}/messages/{mid}` | delete for everyone (author or channel owner) |
| POST | `/api/channels/{id}/messages/{mid}/react` | add / change / remove your reaction `{emoji}` |
| POST | `/api/channels/{id}/read?message_id=` | mark as read |
| GET | `/api/media/{name}` | photo / video / file (supports Range, for video seeking) |
| GET | `/api/health` | status + number of users online |

### WebSocket `/ws?token=<jwt>`

```jsonc
// client → server
{"type": "send", "channel_id": 1, "text": "hi", "client_id": "abc", "reply_to": 41}   // reply_to is optional
{"type": "typing", "channel_id": 1}
{"type": "ping"}

// server → client
{"type": "message",   "message": {"id": 42, "channel_id": 1, "author_id": 7, "author_name": "Alice", "text": "hi",
                                  "created_at": "…", "attachment": null, "reply_to": null, "edited_at": null, "reactions": {}}}
{"type": "edited",    "message": {…}}
{"type": "deleted",   "channel_id": 1, "id": 42}
{"type": "reactions", "channel_id": 1, "message_id": 42, "reactions": {"👍": [7, 9]}}
{"type": "read",      "channel_id": 1, "user_id": 9, "message_id": 42}
{"type": "profile",   "user": {"id": 7, "username": "alice", "display_name": "Alice", "avatar_url": "/api/media/av_….jpg"}}
{"type": "typing",    "channel_id": 1, "user_id": 7, "name": "Alice"}
{"type": "ack",       "client_id": "abc", "id": 42}
{"type": "error",     "detail": "Not a member"}
```

## Load test

```bash
pip install httpx websockets
python loadtest/spam.py --host http://localhost:8080 --users 50 --messages 200
python loadtest/spam.py --host http://localhost:8080 --users 100 --messages 100 --rate 5   # 5 msg/s per user
```

The script creates N bot users in one new channel, opens N WebSockets, sends from every bot at once and checks that **every member received every message**. Each message goes to all N members, so 50 users × 200 messages = 10,000 messages = 500,000 deliveries.

Example (single backend process, database on the same machine):

```
messages sent      : 1000         (20 users × 50)
deliveries         : 20000 / 20000
errors             : 0
throughput (out)   : 8,000–14,000 deliveries/s
```

With all messages fired at the same instant, latency is mostly queuing (around 1 s). At a steady rate (`--users 50 --messages 40 --rate 5`, 100,000 deliveries) p50 / p95 / p99 latency was 170 / 266 / 304 ms with no errors.

**Ways to scale further:** several backend processes with fan-out through Redis pub/sub or Postgres `LISTEN/NOTIFY`; batched inserts; PgBouncer in front of Postgres; partitioning `messages`.

## Git branches

| Branch | Contents |
|---|---|
| `main` | stable version |
| `develop` | integration branch |
| `feature/backend` | FastAPI, PostgreSQL, WebSocket |
| `feature/web-client` | React + Ionic interface |
| `feature/desktop-electron` | Electron desktop app |
| `feature/mobile-capacitor` | Capacitor iPhone / Android app |
| `feature/deploy-loadtest` | Docker, nginx, server script, load test |
| `feature/media` | photos, videos and files in messages |
| `feature/telegram-extras` | replies, edit / delete, reactions, read receipts |
| `feature/profiles` | profile pictures and display names |

Flow: `feature/*` → `develop` → `main`.

## Roadmap

- [x] Media and file attachments
- [x] Replies, editing, reactions, read receipts
- [x] Profile pictures
- [ ] "Online / last seen" and a bio on profiles
- [ ] Vector database: message embeddings in PostgreSQL with `pgvector` for meaning-based search
- [ ] Full-text message search with ElasticSearch
- [ ] Direct messages and private channels
- [ ] Push notifications
- [ ] HTTPS
