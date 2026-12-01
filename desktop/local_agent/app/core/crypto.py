from pathlib import Path

from cryptography.fernet import Fernet, InvalidToken

from app.core.errors import AppError


class SecretBox:
    """Fernet wrapper for encrypting BYOK provider secrets at rest on local disk."""

    def __init__(self, data_dir: Path, configured_key: str = "") -> None:
        key_bytes = self._resolve_key(data_dir, configured_key.strip())
        self._fernet = Fernet(key_bytes)

    @staticmethod
    def _resolve_key(data_dir: Path, configured_key: str) -> bytes:
        if configured_key:
            try:
                raw = configured_key.encode("utf-8")
                Fernet(raw)
                return raw
            except Exception as exc:
                raise AppError(500, "INTERNAL_ERROR", "ENCRYPTION_KEY 不是合法的 Fernet 密钥") from exc

        data_dir.mkdir(parents=True, exist_ok=True)
        key_file = data_dir / ".fernet.key"
        if key_file.exists():
            raw = key_file.read_bytes().strip()
            Fernet(raw)
            return raw

        raw = Fernet.generate_key()
        key_file.write_bytes(raw)
        return raw

    def encrypt(self, plaintext: str) -> str:
        if not plaintext:
            return ""
        return self._fernet.encrypt(plaintext.encode("utf-8")).decode("utf-8")

    def decrypt(self, ciphertext: str) -> str:
        if not ciphertext:
            return ""
        try:
            return self._fernet.decrypt(ciphertext.encode("utf-8")).decode("utf-8")
        except InvalidToken as exc:
            raise AppError(500, "INTERNAL_ERROR", "本地密钥解密失败") from exc
