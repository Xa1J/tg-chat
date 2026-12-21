from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field

from .config import MESSAGE_MAX_LEN


class RegisterIn(BaseModel):
    username: str = Field(min_length=3, max_length=32, pattern=r"^[a-zA-Z0-9_]+$")
    password: str = Field(min_length=6, max_length=128)
    display_name: str | None = Field(default=None, max_length=64)


class LoginIn(BaseModel):
    username: str
    password: str


class UserOut(BaseModel):
    id: int
    username: str
    display_name: str
    avatar_url: str | None = None   # e.g. /api/media/av_….jpg — prefix with the server address


class ProfileIn(BaseModel):
    display_name: str = Field(min_length=1, max_length=64)


class TokenOut(BaseModel):
    token: str
    user: UserOut


class ChannelIn(BaseModel):
    title: str = Field(min_length=1, max_length=128)
    description: str = Field(default="", max_length=512)


class MessageIn(BaseModel):
    text: str = Field(min_length=1, max_length=MESSAGE_MAX_LEN)
    reply_to: int | None = None


class MessageEdit(BaseModel):
    text: str = Field(max_length=MESSAGE_MAX_LEN)   # may be empty only for a photo/file (removes caption)


REACTIONS = ["👍", "❤️", "😂", "😮", "😢", "🔥", "👏", "🎉"]


class ReactionIn(BaseModel):
    emoji: str


class ReplyOut(BaseModel):
    """Short preview of the message being replied to."""
    id: int
    author_id: int
    author_name: str
    text: str
    kind: str | None = None   # attachment kind, if the original had one


class AttachmentOut(BaseModel):
    url: str          # relative, e.g. /api/media/3f2a….jpg — prefix with the server address
    name: str
    kind: str         # image | video | audio | file
    size: int


class MessageOut(BaseModel):
    id: int
    channel_id: int
    author_id: int
    author_name: str
    text: str
    created_at: datetime
    attachment: AttachmentOut | None = None
    reply_to: ReplyOut | None = None
    edited_at: datetime | None = None
    reactions: dict[str, list[int]] = {}   # emoji -> ids of users who reacted


class ChannelOut(BaseModel):
    id: int
    title: str
    description: str
    owner_id: int
    is_member: bool
    members: int
    unread: int = 0
    last_message: MessageOut | None = None
    others_read_id: int = 0   # highest message id another member has read (for ✓✓)
