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
    model_config = ConfigDict(from_attributes=True)
    id: int
    username: str
    display_name: str


class TokenOut(BaseModel):
    token: str
    user: UserOut


class ChannelIn(BaseModel):
    title: str = Field(min_length=1, max_length=128)
    description: str = Field(default="", max_length=512)


class MessageIn(BaseModel):
    text: str = Field(min_length=1, max_length=MESSAGE_MAX_LEN)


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


class ChannelOut(BaseModel):
    id: int
    title: str
    description: str
    owner_id: int
    is_member: bool
    members: int
    unread: int = 0
    last_message: MessageOut | None = None
