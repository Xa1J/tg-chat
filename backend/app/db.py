from datetime import datetime, timezone

from sqlalchemy import (
    BigInteger, DateTime, ForeignKey, Index, String, Text, UniqueConstraint,
)
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column

from .config import DATABASE_URL

engine = create_async_engine(DATABASE_URL, pool_size=20, max_overflow=20, pool_pre_ping=True)
SessionLocal = async_sessionmaker(engine, expire_on_commit=False)


def now() -> datetime:
    return datetime.now(timezone.utc)


class Base(DeclarativeBase):
    pass


class User(Base):
    __tablename__ = "users"
    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    username: Mapped[str] = mapped_column(String(32), unique=True, index=True)
    display_name: Mapped[str] = mapped_column(String(64))
    password_hash: Mapped[str] = mapped_column(String(128))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    avatar_path: Mapped[str | None] = mapped_column(String(64), nullable=True)   # file in MEDIA_DIR


class Channel(Base):
    __tablename__ = "channels"
    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    title: Mapped[str] = mapped_column(String(128))
    description: Mapped[str] = mapped_column(String(512), default="")
    owner_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class Membership(Base):
    __tablename__ = "memberships"
    __table_args__ = (UniqueConstraint("channel_id", "user_id"),)
    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    channel_id: Mapped[int] = mapped_column(ForeignKey("channels.id", ondelete="CASCADE"), index=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    last_read_id: Mapped[int] = mapped_column(BigInteger, default=0)
    joined_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class Message(Base):
    __tablename__ = "messages"
    # (channel_id, id DESC) is the hot path: "latest N messages in a channel"
    __table_args__ = (Index("ix_messages_channel_id_id", "channel_id", "id"),)
    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    channel_id: Mapped[int] = mapped_column(ForeignKey("channels.id", ondelete="CASCADE"))
    author_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    text: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    # optional attachment (photo / video / audio / any file)
    file_path: Mapped[str | None] = mapped_column(String(64), nullable=True)   # stored name, e.g. "3f2a….jpg"
    file_name: Mapped[str | None] = mapped_column(String(255), nullable=True)  # original name shown to users
    file_kind: Mapped[str | None] = mapped_column(String(8), nullable=True)    # image | video | audio | file
    file_size: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    # Telegram-style extras
    reply_to_id: Mapped[int | None] = mapped_column(
        ForeignKey("messages.id", ondelete="SET NULL"), nullable=True)
    edited_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class Reaction(Base):
    """One emoji reaction per user per message (like Telegram without Premium)."""
    __tablename__ = "reactions"
    __table_args__ = (UniqueConstraint("message_id", "user_id"),)
    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    message_id: Mapped[int] = mapped_column(ForeignKey("messages.id", ondelete="CASCADE"), index=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    emoji: Mapped[str] = mapped_column(String(16))


# Columns added after v1.0. create_all() doesn't alter existing tables, so add them here
# (keeps databases created by v1.0 working without a migration tool).
UPGRADES = [
    "ALTER TABLE messages ADD COLUMN IF NOT EXISTS file_path VARCHAR(64)",
    "ALTER TABLE messages ADD COLUMN IF NOT EXISTS file_name VARCHAR(255)",
    "ALTER TABLE messages ADD COLUMN IF NOT EXISTS file_kind VARCHAR(8)",
    "ALTER TABLE messages ADD COLUMN IF NOT EXISTS file_size BIGINT",
    "ALTER TABLE messages ADD COLUMN IF NOT EXISTS reply_to_id BIGINT REFERENCES messages(id) ON DELETE SET NULL",
    "ALTER TABLE messages ADD COLUMN IF NOT EXISTS edited_at TIMESTAMPTZ",
    "ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_path VARCHAR(64)",
]


async def init_db() -> None:
    from sqlalchemy import text
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
        for stmt in UPGRADES:
            await conn.execute(text(stmt))


async def get_session():
    async with SessionLocal() as session:
        yield session


__all__ = ["AsyncSession", "Base", "Channel", "Membership", "Message", "Reaction", "User",
           "SessionLocal", "get_session", "init_db", "engine"]
