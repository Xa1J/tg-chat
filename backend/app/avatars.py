"""Profile pictures: validated, cropped to a square and resized on the server.

Re-encoding with Pillow means the stored file is always a clean JPEG: it can't contain
scripts, it's small (a few dozen KB), and the photo's EXIF data (GPS location!) is dropped.
"""
import io
import os
import uuid

from fastapi import HTTPException, UploadFile
from PIL import Image, ImageOps, UnidentifiedImageError

from .config import MEDIA_DIR

MAX_BYTES = 10 * 1024 * 1024
SIZE = 512                         # stored as 512×512, shown at 34–120 px
Image.MAX_IMAGE_PIXELS = 50_000_000   # refuse "decompression bomb" images


async def save_avatar(file: UploadFile) -> str:
    data = await file.read(MAX_BYTES + 1)
    if len(data) > MAX_BYTES:
        raise HTTPException(413, "Photo is larger than 10 MB")
    try:
        img = Image.open(io.BytesIO(data))
        img.load()
    except (UnidentifiedImageError, OSError, Image.DecompressionBombError):
        raise HTTPException(422, "That file isn't a photo we can read (use JPG, PNG, WEBP or GIF)")
    img = ImageOps.exif_transpose(img)            # respect phone camera rotation
    img = ImageOps.fit(img.convert("RGB"), (SIZE, SIZE), Image.LANCZOS)   # centre square crop
    os.makedirs(MEDIA_DIR, exist_ok=True)
    name = f"av_{uuid.uuid4().hex}.jpg"
    img.save(os.path.join(MEDIA_DIR, name), "JPEG", quality=85, optimize=True)
    return name


def delete_file(name: str | None) -> None:
    if name:
        try:
            os.remove(os.path.join(MEDIA_DIR, os.path.basename(name)))
        except OSError:
            pass
