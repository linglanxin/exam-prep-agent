import ipaddress
import socket
from pathlib import Path
from typing import Callable
from urllib.parse import urljoin, urlparse

import httpx

from app.core.errors import AppError

ResolverFn = Callable[[str, int], list[tuple]]
MAX_URL_BYTES = 10 * 1024 * 1024
URL_TIMEOUT_SEC = 15.0
MAX_REDIRECTS = 5


def _assert_public_ip(ip_str: str) -> None:
    try:
        ip = ipaddress.ip_address(ip_str)
    except ValueError as exc:
        raise AppError(400, "SSRF_BLOCKED", f"无法解析 IP 地址: {ip_str}") from exc

    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped is not None:
        ip = ip.ipv4_mapped

    if (
        ip.is_private
        or ip.is_loopback
        or ip.is_link_local
        or ip.is_multicast
        or ip.is_reserved
        or ip.is_unspecified
    ):
        raise AppError(400, "SSRF_BLOCKED", f"禁止访问内网或回环地址 ({ip})")


def validate_public_url(url: str, resolver: ResolverFn = socket.getaddrinfo) -> str:
    parsed = urlparse(url.strip())
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        raise AppError(400, "SSRF_BLOCKED", "仅允许导入 http:// 或 https:// 公开链接")

    hostname = parsed.hostname
    try:
        _assert_public_ip(hostname)
        return url.strip()
    except AppError as exc:
        # Either hostname is a private IP literal (must raise) or a domain name to resolve via DNS.
        try:
            ipaddress.ip_address(hostname)
            raise exc
        except ValueError:
            pass

    port = parsed.port or (443 if parsed.scheme == "https" else 80)
    try:
        infos = resolver(hostname, port)
    except OSError as exc:
        raise AppError(400, "SSRF_BLOCKED", f"域名解析失败: {hostname}") from exc

    if not infos:
        raise AppError(400, "SSRF_BLOCKED", f"域名无有效解析记录: {hostname}")

    for entry in infos:
        sockaddr = entry[4]
        if sockaddr:
            _assert_public_ip(sockaddr[0])
    return url.strip()


def download_public_url(
    url: str,
    dest_dir: Path,
    *,
    resolver: ResolverFn = socket.getaddrinfo,
    transport: httpx.BaseTransport | None = None,
) -> Path:
    """Download a public HTTP(S) resource with DNS SSRF guard, redirect re-validation, 15s timeout, and 10MB cap."""
    current = validate_public_url(url, resolver=resolver)
    dest_dir.mkdir(parents=True, exist_ok=True)

    with httpx.Client(timeout=URL_TIMEOUT_SEC, follow_redirects=False, transport=transport) as client:
        for _ in range(MAX_REDIRECTS + 1):
            with client.stream("GET", current) as resp:
                if resp.status_code in (301, 302, 303, 307, 308):
                    loc = resp.headers.get("Location")
                    if not loc:
                        raise AppError(502, "UPSTREAM_ERROR", "重定向响应缺少 Location")
                    next_url = urljoin(current, loc)
                    current = validate_public_url(next_url, resolver=resolver)
                    continue

                if resp.status_code >= 400:
                    raise AppError(502, "UPSTREAM_ERROR", f"下载公开链接失败，HTTP {resp.status_code}")

                content_len = resp.headers.get("Content-Length")
                if content_len and int(content_len) > MAX_URL_BYTES:
                    raise AppError(413, "FILE_TOO_LARGE", "链接目标文件超过 10MB 上限")

                parsed = urlparse(current)
                filename = Path(parsed.path).name or "downloaded_material.pdf"
                target = dest_dir / filename
                written = 0
                with target.open("wb") as fp:
                    for chunk in resp.iter_bytes(64 * 1024):
                        written += len(chunk)
                        if written > MAX_URL_BYTES:
                            fp.close()
                            target.unlink(missing_ok=True)
                            raise AppError(413, "FILE_TOO_LARGE", "链接目标文件超过 10MB 上限")
                        fp.write(chunk)
                return target

    raise AppError(400, "SSRF_BLOCKED", "公开链接重定向次数过多")
