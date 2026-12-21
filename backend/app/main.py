import os
from contextlib import asynccontextmanager
from datetime import datetime, timezone

from fastapi import (
    Depends, FastAPI, File, Form, HTTPException, Query, UploadFile, WebSocket, WebSocketDisconnect,
)
from fastapi.middleware.cors import CORSMiddleware
from pydantic import ValidationError
from sqlalchemy import and_, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from .auth import create_token, current_user, decode_token, hash_password, verify_password
from .config import CORS_ORIGINS, MEDIA_DIR, MESSAGE_MAX_LEN
from .db import Channel, Membership, Message, Reaction, SessionLocal, User, get_session, init_db
from .avatars import delete_file, save_avatar
from .media import kind_of, save_upload, serve
from .realtime import hub
from .schemas import (
    REACTIONS, AttachmentOut, ChannelIn, ChannelOut, LoginIn, MessageEdit, MessageIn, MessageOut,
    ProfileIn, ReactionIn, RegisterIn, ReplyOut, TokenOut, UserOut,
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

def user_out(u: User) -> UserOut:
    return UserOut(id=u.id, username=u.username, display_name=u.display_name,
                   avatar_url=f"/api/media/{u.avatar_path}" if u.avatar_path else None)


async def announce_profile(session: AsyncSession, user: User) -> None:
    """Tell everyone who shares a channel with this user (and the user's other devices)."""
    my_channels = select(Membership.channel_id).where(Membership.user_id == user.id)
    ids = set(await session.scalars(
        select(Membership.user_id).where(Membership.channel_id.in_(my_channels)).distinct()))
    ids.add(user.id)
    await hub.send_to_users(ids, {"type": "profile", "user": user_out(user).model_dump()})

def msg_out(m: Message, author_name: str, reply: ReplyOut | None = None,
            reactions: dict[str, list[int]] | None = None) -> MessageOut:
    att = None
    if m.file_path:
        att = AttachmentOut(url=f"/api/media/{m.file_path}", name=m.file_name or m.file_path,
                            kind=m.file_kind or "file", size=m.file_size or 0)
    return MessageOut(id=m.id, channel_id=m.channel_id, author_id=m.author_id,
                      author_name=author_name, text=m.text, created_at=m.created_at, attachment=att,
                      reply_to=reply, edited_at=m.edited_at, reactions=reactions or {})


async def reply_previews(session: AsyncSession, ids: set[int]) -> dict[int, ReplyOut]:
    if not ids:
        return {}
    rows = await session.execute(
        select(Message, User.display_name).join(User, User.id == Message.author_id)
        .where(Message.id.in_(ids)))
    return {m.id: ReplyOut(id=m.id, author_id=m.author_id, author_name=name,
                           text=(m.text or "")[:120], kind=m.file_kind)
            for m, name in rows.all()}


async def reactions_for(session: AsyncSession, ids: list[int]) -> dict[int, dict[str, list[int]]]:
    out: dict[int, dict[str, list[int]]] = {}
    if not ids:
        return out
    rows = await session.execute(
        select(Reaction.message_id, Reaction.emoji, Reaction.user_id)
        .where(Reaction.message_id.in_(ids)).order_by(Reaction.id))
    for mid, emoji, uid in rows.all():
        out.setdefault(mid, {}).setdefault(emoji, []).append(uid)
    return out


async def serialize(session: AsyncSession, rows: list[tuple[Message, str]]) -> list[MessageOut]:
    """Messages with reply previews and reactions, loaded in two batch queries."""
    replies = await reply_previews(session, {m.reply_to_id for m, _ in rows if m.reply_to_id})
    reacts = await reactions_for(session, [m.id for m, _ in rows])
    return [msg_out(m, name, replies.get(m.reply_to_id) if m.reply_to_id else None, reacts.get(m.id))
            for m, name in rows]


async def get_message_or_404(session: AsyncSession, channel_id: int, message_id: int) -> Message:
    m = await session.get(Message, message_id)
    if not m or m.channel_id != channel_id:
        raise HTTPException(404, "Message not found")
    return m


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
                       reply_to: int | None = None, **attachment) -> MessageOut:
    reply = None
    if reply_to:
        reply = (await reply_previews(session, {reply_to})).get(reply_to)
        target = await session.get(Message, reply_to) if reply else None
        if not target or target.channel_id != channel_id:   # can only reply within the channel
            reply, reply_to = None, None
    m = Message(channel_id=channel_id, author_id=user.id, text=text, reply_to_id=reply_to, **attachment)
    session.add(m)
    await session.commit()
    out = msg_out(m, user.display_name, reply)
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
    return TokenOut(token=create_token(user.id), user=user_out(user))


@app.post("/api/auth/login", response_model=TokenOut)
async def login(data: LoginIn, session: AsyncSession = Depends(get_session)):
    user = await session.scalar(select(User).where(User.username == data.username.lower()))
    if not user or not verify_password(data.password, user.password_hash):
        raise HTTPException(401, "Wrong username or password")
    return TokenOut(token=create_token(user.id), user=user_out(user))


@app.get("/api/me", response_model=UserOut)
async def me(user: User = Depends(current_user)):
    return user_out(user)


# ---------- profiles ----------

@app.patch("/api/me", response_model=UserOut)
async def update_profile(data: ProfileIn, user: User = Depends(current_user),
                         session: AsyncSession = Depends(get_session)):
    """Change your display name."""
    user.display_name = data.display_name.strip() or user.display_name
    await session.commit()
    await announce_profile(session, user)
    return user_out(user)


@app.post("/api/me/avatar", response_model=UserOut)
async def upload_avatar(file: UploadFile = File(...), user: User = Depends(current_user),
                        session: AsyncSession = Depends(get_session)):
    """Set your profile picture (any common photo format, up to 10 MB)."""
    old = user.avatar_path
    user.avatar_path = await save_avatar(file)
    await session.commit()
    delete_file(old)
    await announce_profile(session, user)
    return user_out(user)


@app.delete("/api/me/avatar", response_model=UserOut)
async def remove_avatar(user: User = Depends(current_user), session: AsyncSession = Depends(get_session)):
    old = user.avatar_path
    user.avatar_path = None
    await session.commit()
    delete_file(old)
    await announce_profile(session, user)
    return user_out(user)


@app.get("/api/users", response_model=list[UserOut])
async def get_users(ids: str = Query(..., description="Comma-separated user ids, e.g. 1,2,3"),
                    _: User = Depends(current_user), session: AsyncSession = Depends(get_session)):
    """Names and profile pictures for a set of users (the app caches these)."""
    wanted = {int(x) for x in ids.split(",") if x.strip().isdigit()}
    if not wanted:
        return []
    if len(wanted) > 200:
        raise HTTPException(422, "At most 200 ids at a time")
    users = await session.scalars(select(User).where(User.id.in_(wanted)))
    return [user_out(u) for u in users]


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

    # for ✓✓: the furthest any *other* member has read in each joined channel
    others_read: dict[int, int] = {}
    if joined:
        res = await session.execute(
            select(Membership.channel_id, func.max(Membership.last_read_id))
            .where(Membership.channel_id.in_([cid for cid, _ in joined]), Membership.user_id != user.id)
            .group_by(Membership.channel_id))
        others_read = {cid: rid or 0 for cid, rid in res.all()}

    result = [
        ChannelOut(id=ch.id, title=ch.title, description=ch.description, owner_id=ch.owner_id,
                   is_member=bool(mem_id), members=cnt or 0, unread=unread.get(ch.id, 0),
                   last_message=last_msgs.get(ch.id), others_read_id=others_read.get(ch.id, 0))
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
    return await serialize(session, [(m, name) for m, name in reversed(rows)])


@app.post("/api/channels/{channel_id}/messages", response_model=MessageOut, status_code=201)
async def send_message(channel_id: int, data: MessageIn, user: User = Depends(current_user),
                       session: AsyncSession = Depends(get_session)):
    await require_member(session, channel_id, user.id)
    return await save_message(session, channel_id, user, data.text.strip() or data.text, data.reply_to)


@app.post("/api/channels/{channel_id}/media", response_model=MessageOut, status_code=201)
async def send_media(
    channel_id: int,
    file: UploadFile = File(...),
    text: str = Form("", max_length=MESSAGE_MAX_LEN, description="Optional caption"),
    reply_to: int | None = Form(None, description="Id of the message this replies to"),
    user: User = Depends(current_user),
    session: AsyncSession = Depends(get_session),
):
    """Send a photo, video, audio or any file (multipart/form-data), with an optional caption."""
    await require_member(session, channel_id, user.id)
    stored, size = await save_upload(file)
    name = (file.filename or stored).replace("/", "_").replace("\\", "_")[-255:]
    return await save_message(session, channel_id, user, text.strip(), reply_to, file_path=stored,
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
        # lets senders turn ✓ into ✓✓
        await hub.broadcast(channel_id, {"type": "read", "channel_id": channel_id,
                                         "user_id": user.id, "message_id": message_id})
    return {"ok": True}


@app.patch("/api/channels/{channel_id}/messages/{message_id}", response_model=MessageOut)
async def edit_message(channel_id: int, message_id: int, data: MessageEdit,
                       user: User = Depends(current_user), session: AsyncSession = Depends(get_session)):
    """Edit your own message's text (or a photo's caption)."""
    await require_member(session, channel_id, user.id)
    m = await get_message_or_404(session, channel_id, message_id)
    if m.author_id != user.id:
        raise HTTPException(403, "You can only edit your own messages")
    text = data.text.strip()
    if not text and not m.file_path:
        raise HTTPException(422, "Message can't be empty")
    if text != m.text:
        m.text = text
        m.edited_at = datetime.now(timezone.utc)
        await session.commit()
    out = (await serialize(session, [(m, user.display_name)]))[0]
    await hub.broadcast(channel_id, {"type": "edited", "message": out.model_dump(mode="json")})
    return out


@app.delete("/api/channels/{channel_id}/messages/{message_id}")
async def delete_message(channel_id: int, message_id: int, user: User = Depends(current_user),
                         session: AsyncSession = Depends(get_session)):
    """Delete for everyone. Allowed for the author and the channel's owner."""
    ch = await get_channel_or_404(session, channel_id)
    await require_member(session, channel_id, user.id)
    m = await get_message_or_404(session, channel_id, message_id)
    if m.author_id != user.id and ch.owner_id != user.id:
        raise HTTPException(403, "You can only delete your own messages")
    stored = m.file_path
    await session.delete(m)
    await session.commit()
    if stored:
        try:
            os.remove(os.path.join(MEDIA_DIR, stored))
        except OSError:
            pass
    await hub.broadcast(channel_id, {"type": "deleted", "channel_id": channel_id, "id": message_id})
    return {"ok": True}


@app.post("/api/channels/{channel_id}/messages/{message_id}/react")
async def react(channel_id: int, message_id: int, data: ReactionIn,
                user: User = Depends(current_user), session: AsyncSession = Depends(get_session)):
    """Toggle a reaction. One per user: choosing another emoji replaces yours, the same one removes it."""
    if data.emoji not in REACTIONS:
        raise HTTPException(422, f"Reaction must be one of {' '.join(REACTIONS)}")
    await require_member(session, channel_id, user.id)
    await get_message_or_404(session, channel_id, message_id)
    mine = await session.scalar(select(Reaction).where(
        Reaction.message_id == message_id, Reaction.user_id == user.id))
    if mine and mine.emoji == data.emoji:
        await session.delete(mine)
    elif mine:
        mine.emoji = data.emoji
    else:
        session.add(Reaction(message_id=message_id, user_id=user.id, emoji=data.emoji))
    try:
        await session.commit()
    except IntegrityError:   # double click raced with itself
        await session.rollback()
    reactions = (await reactions_for(session, [message_id])).get(message_id, {})
    await hub.broadcast(channel_id, {"type": "reactions", "channel_id": channel_id,
                                     "message_id": message_id, "reactions": reactions})
    return {"reactions": reactions}


# ---------- websocket ----------

@app.websocket("/ws")
async def ws_endpoint(ws: WebSocket, token: str):
    """Client -> server: {"type":"send","channel_id":1,"text":"hi","reply_to":5?} | {"type":"typing","channel_id":1}
    Server -> client: message | edited | deleted | reactions | read | typing | ack | error  (see README)"""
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
                    user = await session.get(User, user.id) or user   # pick up name changes
                    if not await membership(session, cid, user.id):
                        await ws.send_json({"type": "error", "detail": "Not a member"})
                        continue
                    reply_to = data.get("reply_to")
                    out = await save_message(session, cid, user, text,
                                             int(reply_to) if str(reply_to or "").isdigit() else None)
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
