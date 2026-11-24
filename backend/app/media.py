"""Storing and serving uploaded files.

Files get a random name on disk, so links can't be guessed. Only common photo, video and
audio formats are shown inline; everything else (including HTML and SVG, which could run
scripts on our origin) is always served as a download.
"""
import os
import uuid

from fastapi import HTTPException, UploadFile
from fastapi.responses import FileResponse

from .config import MAX_UPLOAD_MB, MEDIA_DIR

INLINE_TYPES = {
    # ext: (kind, mime)
    ".jpg": ("image", "image/jpeg"), ".jpeg": ("image", "image/jpeg"), ".png": ("image", "image/png"),
    ".gif": ("image", "image/gif"), ".webp": ("image", "image/webp"), ".heic": ("file", "image/heic"),
    ".mp4": ("video", "video/mp4"), ".webm": ("video", "video/webm"), ".mov": ("video", "video/quicktime"),
    ".m4v": ("video", "video/mp4"),
    ".mp3": ("audio", "audio/mpeg"), ".m4a": ("audio", "audio/mp4"), ".ogg": ("audio", "audio/ogg"),
    ".oga": ("audio", "audio/ogg"), ".wav": ("audio", "audio/wav"), ".aac": ("audio", "audio/aac"),
}
CHUNK = 1024 * 1024


def ext_of(filename: str) -> str:
    ext = os.path.splitext(filename or "")[1].lower()
    return ext if ext.replace(".", "").isalnum() and len(ext) <= 10 else ""


def kind_of(filename: str) -> str:
    return INLINE_TYPES.get(ext_of(filename), ("file", ""))[0]


async def save_upload(file: UploadFile) -> tuple[str, int]:
    """Stream the upload to disk. Returns (stored_name, size). Rejects files over the limit."""
    os.makedirs(MEDIA_DIR, exist_ok=True)
    stored = uuid.uuid4().hex + ext_of(file.filename or "")
    path = os.path.join(MEDIA_DIR, stored)
    limit = MAX_UPLOAD_MB * 1024 * 1024
    size = 0
    try:
        with open(path, "wb") as out:
            while chunk := await file.read(CHUNK):
                size += len(chunk)
                if size > limit:
                    raise HTTPException(413, f"File is larger than {MAX_UPLOAD_MB} MB")
                out.write(chunk)
    except BaseException:
        if os.path.exists(path):
            os.remove(path)
        raise
    if size == 0:
        os.remove(path)
        raise HTTPException(400, "File is empty")
    return stored, size


def serve(stored: str, original_name: str | None) -> FileResponse:
    if stored != os.path.basename(stored) or stored.startswith("."):
        raise HTTPException(404)
    path = os.path.join(MEDIA_DIR, stored)
    if not os.path.isfile(path):
        raise HTTPException(404)
    kind, mime = INLINE_TYPES.get(ext_of(stored), ("file", ""))
    headers = {
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "sandbox",
        "Cache-Control": "public, max-age=31536000, immutable",
    }
    if kind == "file":
        return FileResponse(path, media_type="application/octet-stream", headers=headers,
                            filename=original_name or stored, content_disposition_type="attachment")
    return FileResponse(path, media_type=mime, headers=headers)
