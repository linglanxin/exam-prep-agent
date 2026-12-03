import hmac

from fastapi import Request

from app.core.errors import AppError


def verify_local_request(request: Request) -> None:
    """Enforce X-Local-Token and Origin whitelist on every /local/* endpoint."""
    settings = request.app.state.settings
    expected = settings.local_api_token
    provided = request.headers.get("X-Local-Token", "")

    if not expected or not provided or not hmac.compare_digest(provided, expected):
        raise AppError(401, "INVALID_LOCAL_TOKEN", "缺少或无效的 X-Local-Token 本地安全令牌")

    origin = request.headers.get("Origin")
    if origin:
        normalized = origin.rstrip("/")
        allowed = {item.rstrip("/") for item in settings.allowed_origins}
        if normalized not in allowed:
            raise AppError(403, "ORIGIN_FORBIDDEN", "请求 Origin 不在本地白名单内", {"origin": origin})

    cloud_token = (request.headers.get("X-Cloud-Token") or "").strip()
    if cloud_token:
        settings.cloud_auth_token = cloud_token
