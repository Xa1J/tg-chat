import os

DATABASE_URL = os.getenv(
    "DATABASE_URL", "postgresql+asyncpg://chat:chat@localhost:5432/chat"
)
JWT_SECRET = os.getenv("JWT_SECRET", "change-me-in-production")
JWT_TTL_HOURS = int(os.getenv("JWT_TTL_HOURS", "168"))
CORS_ORIGINS = os.getenv("CORS_ORIGINS", "*").split(",")
MESSAGE_MAX_LEN = 4096
