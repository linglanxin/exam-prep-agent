import os
from dataclasses import dataclass, field
from pathlib import Path

DEFAULT_ALLOWED_ORIGINS = (
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "http://localhost:4173",
    "http://127.0.0.1:4173",
    "app://exam-prep",
    "app://.",
    "null",
)


@dataclass
class Settings:
    """Runtime settings for local_agent loaded from environment or test overrides."""

    data_dir: Path = field(default_factory=lambda: Path(os.getenv("LOCAL_AGENT_DATA_DIR", "./data")))
    local_api_token: str = field(default_factory=lambda: os.getenv("LOCAL_API_TOKEN", ""))
    cloud_helper_url: str = field(default_factory=lambda: os.getenv("CLOUD_HELPER_URL", "http://127.0.0.1:8080").rstrip("/"))
    cloud_auth_token: str = field(default_factory=lambda: os.getenv("CLOUD_AUTH_TOKEN", ""))
    encryption_key: str = field(default_factory=lambda: os.getenv("ENCRYPTION_KEY", ""))
    max_upload_mb: int = field(default_factory=lambda: int(os.getenv("MAX_UPLOAD_MB", "50")))
    allowed_origins: tuple[str, ...] = DEFAULT_ALLOWED_ORIGINS

    @classmethod
    def from_env(cls) -> "Settings":
        return cls()
