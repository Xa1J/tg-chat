from contextlib import asynccontextmanager

from fastapi import (
    Depends, FastAPI, File, Form, HTTPException, Query, UploadFile, WebSocket, WebSocketDisconnect,
)
from fastapi.middleware.cors import CORSMiddleware
from pydantic import ValidationError
from sqlalchemy import and_, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from .auth import create_token, current_user, decode_token, hash_password, verify_password
from .config import CORS_ORIGINS, MESSAGE_MAX_LEN
from .db import Channel, Membership, Message, SessionLocal, User, get_session, init_db
from .media import kind_of, save_upload, serve
from .realtime import hub
from .schemas import (
    AttachmentOut, ChannelIn, ChannelOut, LoginIn, MessageIn, MessageOut, RegisterIn, TokenOut,
    UserOut,
)


@asynccontextmanager
async def lifespan(_: FastAPI):
    await init_db()
    yield


app = FastAPI(title="TG Chat API", version="1.0.0", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware, allow_origins=CORS_ORIGINS, allow_methods=["*"], allow_headers=["*"],
)


# ---------- helpers ----------

def msg_out(m: Message, author_name: str) -> MessageOut:
    att = None
    if m.file_path:
        att = AttachmentOut(url=f"/api/media/{m.file_path}", name=m.file_name or m.file_path,
                            kind=m.file_kind or "file", size=m.file_size or 0)
    return MessageOut(id=m.id, channel_id=m.channel_id, author_id=m.author_id,
                      author_name=author_name, text=m.text, created_at=m.created_at, attachment=att)


async def get_channel_or_404(session: AsyncSession, channel_id: int) -> Channel:
    ch = await session.get(Channel, channel_id)
    if not ch:
        raise HTTPException(404, "Channel not found")
    return ch


async def membership(session: AsyncSession, channel_id: int, user_id: int) -> Membership | None:
    return await session.scalar(select(Membership).where(
        Membership.channel_id == channel_id, Membership.user_id == user_id))


async def require_member(session: AsyncSession, channel_id: int, user_id: int) -> Membership:
    await get_channel_or_404(session, channel_id)
    m = await membership(session, channel_id, user_id)
    if not m:
        raise HTTPException(403, "Join the channel first")
    return m


async def save_message(session: AsyncSession, channel_id: int, user: User, text: str,
                       **attachment) -> MessageOut:
    m = Message(channel_id=channel_id, author_id=user.id, text=text, **attachment)
    session.add(m)
    await session.commit()
    out = msg_out(m, user.display_name)
    await hub.broadcast(channel_id, {"type": "message", "message": out.model_dump(mode="json")})
    return out


# ---------- health ----------

@app.get("/api/health")
async def health():
    return {"status": "ok", "online": hub.online}


# ---------- auth ----------

@app.post("/api/auth/register", response_model=TokenOut)
async def register(data: RegisterIn, session: AsyncSession = Depends(get_session)):
    user = User(username=data.username.lower(), display_name=data.display_name or data.username,
                password_hash=hash_password(data.password))
    session.add(user)
    try:
        await session.commit()
    except IntegrityError:
        raise HTTPException(409, "Username already taken")
    return TokenOut(token=create_token(user.id), user=UserOut.model_validate(user))


@app.post("/api/auth/login", response_model=TokenOut)
async def login(data: LoginIn, session: AsyncSession = Depends(get_session)):
    user = await session.scalar(select(User).where(User.username == data.username.lower()))
    if not user or not verify_password(data.password, user.password_hash):
        raise HTTPException(401, "Wrong username or password")
    return TokenOut(token=create_token(user.id), user=UserOut.model_validate(user))


@app.get("/api/me", response_model=UserOut)
async def me(user: User = Depends(current_user)):
    return user


# ---------- channels ----------

@app.get("/api/channels", response_model=list[ChannelOut])
async def list_channels(
    q: str | None = None,
    user: User = Depends(current_user),
    session: AsyncSession = Depends(get_session),
):
    """All channels; joined ones first, sorted by latest activity (like Telegram)."""
    last_id = (select(Message.channel_id, func.max(Message.id).label("mid"))
               .group_by(Message.channel_id).subquery())
    member_count = (select(Membership.channel_id, func.count().label("cnt"))
                    .group_by(Membership.channel_id).subquery())
    my = select(Membership).where(Membership.user_id == user.id).subquery()

    stmt = (
        select(Channel, last_id.c.mid, member_count.c.cnt, my.c.last_read_id, my.c.id)
        .outerjoin(last_id, last_id.c.channel_id == Channel.id)
        .outerjoin(member_count, member_count.c.channel_id == Channel.id)
        .outerjoin(my, my.c.channel_id == Channel.id)
    )
    if q:
        stmt = stmt.where(Channel.title.ilike(f"%{q}%"))
    rows = (await session.execute(stmt)).all()

    last_ids = [r[1] for r in rows if r[1]]
    last_msgs: dict[int, MessageOut] = {}
    if last_ids:
        res = await session.execute(
            select(Message, User.display_name).join(User, User.id == Message.author_id)
            .where(Message.id.in_(last_ids)))
        last_msgs = {m.channel_id: msg_out(m, name) for m, name in res.all()}

    # unread counts only for joined channels
    unread: dict[int, int] = {}
    joined = [(r[0].id, r[3] or 0) for r in rows if r[4]]
    for cid, read_id in joined:
        if last_msgs.get(cid) and last_msgs[cid].id > read_id:
            unread[cid] = await session.scalar(select(func.count()).where(
                Message.channel_id == cid, Message.id > read_id)) or 0

    result = [
        ChannelOut(id=ch.id, title=ch.title, description=ch.description, owner_id=ch.owner_id,
                   is_member=bool(mem_id), members=cnt or 0, unread=unread.get(ch.id, 0),
                   last_message=last_msgs.get(ch.id))
        for ch, _mid, cnt, _read, mem_id in rows
    ]
    result.sort(key=lambda c: (not c.is_member,
                               -(c.last_message.created_at.timestamp() if c.last_message else 0)))
    return result


@app.post("/api/channels", response_model=ChannelOut, status_code=201)
async def create_channel(data: ChannelIn, user: User = Depends(current_user),
                         session: AsyncSession = Depends(get_session)):
    ch = Channel(title=data.title, description=data.description, owner_id=user.id)
    session.add(ch)
    await session.flush()
    session.add(Membership(channel_id=ch.id, user_id=user.id))
    await session.commit()
    hub.join(ch.id, user.id)
    return ChannelOut(id=ch.id, title=ch.title, description=ch.description,
                      owner_id=ch.owner_id, is_member=True, members=1)


@app.post("/api/channels/{channel_id}/join")
async def join_channel(channel_id: int, user: User = Depends(current_user),
                       session: AsyncSession = Depends(get_session)):
    await get_channel_or_404(session, channel_id)
    if not await membership(session, channel_id, user.id):
        session.add(Membership(channel_id=channel_id, user_id=user.id))
        try:
            await session.commit()
        except IntegrityError:
            pass
    hub.join(channel_id, user.id)
    return {"ok": True}


@app.post("/api/channels/{channel_id}/leave")
async def leave_channel(channel_id: int, user: User = Depends(current_user),
                        session: AsyncSession = Depends(get_session)):
    m = await membership(session, channel_id, user.id)
    if m:
        await session.delete(m)
        await session.commit()
    hub.leave(channel_id, user.id)
    return {"ok": True}


# ---------- messages ----------

@app.get("/api/channels/{channel_id}/messages", response_model=list[MessageOut])
async def list_messages(
    channel_id: int,
    before: int | None = Query(None, description="Return messages with id < before (paging)"),
    limit: int = Query(50, ge=1, le=200),
    user: User = Depends(current_user),
    session: AsyncSession = Depends(get_session),
):
    await require_member(session, channel_id, user.id)
    stmt = (select(Message, User.display_name).join(User, User.id == Message.author_id)
            .where(Message.channel_id == channel_id))
    if before:
        stmt = stmt.where(Message.id < before)
    rows = (await session.execute(stmt.order_by(Message.id.desc()).limit(limit))).all()
    return [msg_out(m, name) for m, name in reversed(rows)]


@app.post("/api/channels/{channel_id}/messages", response_model=MessageOut, status_code=201)
async def send_message(channel_id: int, data: MessageIn, user: User = Depends(current_user),
                       session: AsyncSession = Depends(get_session)):
    await require_member(session, channel_id, user.id)
    return await save_message(session, channel_id, user, data.text.strip() or data.text)


@app.post("/api/channels/{channel_id}/media", response_model=MessageOut, status_code=201)
async def send_media(
    channel_id: int,
    file: UploadFile = File(...),
    text: str = Form("", max_length=MESSAGE_MAX_LEN, description="Optional caption"),
    user: User = Depends(current_user),
    session: AsyncSession = Depends(get_session),
):
    """Send a photo, video, audio or any file (multipart/form-data), with an optional caption."""
    await require_member(session, channel_id, user.id)
    stored, size = await save_upload(file)
    name = (file.filename or stored).replace("/", "_").replace("\\", "_")[-255:]
    return await save_message(session, channel_id, user, text.strip(), file_path=stored,
                              file_name=name, file_kind=kind_of(stored), file_size=size)


@app.get("/api/media/{stored}")
async def get_media(stored: str, name: str | None = None):
    """Files have random names, so the link itself is the key (like Telegram's file links)."""
    return serve(stored, name)


@app.post("/api/channels/{channel_id}/read")
async def mark_read(channel_id: int, message_id: int, user: User = Depends(current_user),
                    session: AsyncSession = Depends(get_session)):
    m = await require_member(session, channel_id, user.id)
    if message_id > m.last_read_id:
        m.last_read_id = message_id
        await session.commit()
    return {"ok": True}


# ---------- websocket ----------

@app.websocket("/ws")
async def ws_endpoint(ws: WebSocket, token: str):
    """Client -> server: {"type":"send","channel_id":1,"text":"hi"} | {"type":"typing","channel_id":1}
    Server -> client: {"type":"message","message":{...}} | {"type":"typing",...} | {"type":"error",...}"""
    user_id = decode_token(token)
    async with SessionLocal() as session:
        user = await session.get(User, user_id) if user_id else None
        if not user:
            await ws.close(code=4401)
            return
        channel_ids = list(await session.scalars(
            select(Membership.channel_id).where(Membership.user_id == user.id)))
    await ws.accept()
    hub.connect(user.id, ws, channel_ids)
    try:
        while True:
            data = await ws.receive_json()
            kind = data.get("type")
            cid = int(data.get("channel_id", 0))
            if kind == "send":
                try:
                    text = MessageIn(text=data.get("text", "")).text
                except ValidationError:
                    await ws.send_json({"type": "error", "detail": "Invalid message"})
                    continue
                async with SessionLocal() as session:
                    if not await membership(session, cid, user.id):
                        await ws.send_json({"type": "error", "detail": "Not a member"})
                        continue
                    out = await save_message(session, cid, user, text)
                if data.get("client_id"):
                    await ws.send_json({"type": "ack", "client_id": data["client_id"], "id": out.id})
            elif kind == "typing" and user.id in hub.members.get(cid, ()):
                await hub.broadcast(cid, {"type": "typing", "channel_id": cid,
                                          "user_id": user.id, "name": user.display_name})
            elif kind == "ping":
                await ws.send_json({"type": "pong"})
    except (WebSocketDisconnect, RuntimeError):
        pass
    finally:
        hub.disconnect(user.id, ws)
