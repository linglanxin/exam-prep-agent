from typing import Callable

import httpx

from app.core.config import Settings
from app.core.errors import AppError

EmbeddingFn = Callable[[list[str]], list[list[float]]]


class EmbeddingClient:
    """Proxies text chunks to cloud_helper /api/proxy/embeddings (BAAI/bge-m3, 1024-dim)."""

    def __init__(self, settings: Settings, embed_fn: EmbeddingFn | None = None) -> None:
        self.settings = settings
        self._embed_fn = embed_fn

    def embed_texts(self, texts: list[str], cloud_auth_token: str | None = None) -> list[list[float]]:
        if not texts:
            return []
        if self._embed_fn is not None:
            return self._embed_fn(texts)
        token = (cloud_auth_token or self.settings.cloud_auth_token or "").strip()
        if not token:
            raise AppError(401, "UNAUTHORIZED", "未登录云端账号，无法调用 bge-m3 向量化代理")

        url = f"{self.settings.cloud_helper_url}/api/proxy/embeddings"
        try:
            with httpx.Client(timeout=30.0) as client:
                resp = client.post(
                    url,
                    headers={"Authorization": f"Bearer {token}"},
                    json={"inputs": texts},
                )
        except httpx.HTTPError as exc:
            raise AppError(502, "UPSTREAM_ERROR", f"连接 cloud_helper 向量化代理失败: {exc}") from exc

        if resp.status_code >= 400:
            raise AppError(resp.status_code, "UPSTREAM_ERROR", f"向量化代理返回错误: {resp.text}")
        return resp.json()["embeddings"]
