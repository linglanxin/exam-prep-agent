import shutil
import stat
import zipfile
from pathlib import Path

from app.core.errors import AppError

DEFAULT_MAX_EXTRACT_BYTES = 200 * 1024 * 1024
DEFAULT_MAX_EXTRACT_FILES = 200
CHUNK_SIZE = 64 * 1024


def _is_ignored_junk(rel_posix: str) -> bool:
    parts = [p for p in rel_posix.split("/") if p]
    if not parts:
        return True
    if parts[0] == "__MACOSX":
        return True
    basename = parts[-1]
    return basename == ".DS_Store" or basename.startswith("._")


def _is_symlink(info: zipfile.ZipInfo) -> bool:
    mode = (info.external_attr >> 16) & 0o170000
    return stat.S_ISLNK(mode)


def safe_extract_zip(
    zip_path: Path,
    dest_dir: Path,
    *,
    max_bytes: int = DEFAULT_MAX_EXTRACT_BYTES,
    max_files: int = DEFAULT_MAX_EXTRACT_FILES,
) -> list[Path]:
    """Streamingly extract zip archives with Zip Slip, symlink, file-count, and zip-bomb protections."""
    if not zipfile.is_zipfile(zip_path):
        raise AppError(400, "UNSAFE_ARCHIVE", "上传文件不是合法的 ZIP 压缩包")

    dest_root = dest_dir.resolve()
    dest_root.mkdir(parents=True, exist_ok=True)
    extracted: list[Path] = []
    seen_targets: set[str] = set()
    total_written = 0
    file_count = 0

    try:
        with zipfile.ZipFile(zip_path, "r") as zf:
            for info in zf.infolist():
                raw_name = info.filename.replace("\\", "/")
                if _is_ignored_junk(raw_name):
                    continue
                if info.is_dir():
                    continue
                if _is_symlink(info):
                    raise AppError(400, "UNSAFE_ARCHIVE", f"压缩包包含不安全的符号链接: {info.filename}")
                if raw_name.startswith("/") or ":" in raw_name.split("/")[0]:
                    raise AppError(400, "UNSAFE_ARCHIVE", f"压缩包包含非法绝对路径: {info.filename}")

                rel_path = Path(raw_name)
                if ".." in rel_path.parts:
                    raise AppError(400, "UNSAFE_ARCHIVE", f"检测到路径穿越 Zip Slip: {info.filename}")

                target = (dest_root / rel_path).resolve()
                if not target.is_relative_to(dest_root):
                    raise AppError(400, "UNSAFE_ARCHIVE", f"检测到路径越界 Zip Slip: {info.filename}")

                # On Windows, names which differ only by case refer to the same file.
                key = target.relative_to(dest_root).as_posix().casefold()
                if key in seen_targets:
                    raise AppError(400, "UNSAFE_ARCHIVE", f"ZIP 内有重名文件，请先改名后重试: {info.filename}")
                seen_targets.add(key)
                file_count += 1
                if file_count > max_files:
                    raise AppError(400, "UNSAFE_ARCHIVE", f"压缩包内文件数量超过上限 ({max_files})")

                target.parent.mkdir(parents=True, exist_ok=True)
                with zf.open(info, "r") as src, target.open("wb") as dst:
                    while True:
                        chunk = src.read(CHUNK_SIZE)
                        if not chunk:
                            break
                        total_written += len(chunk)
                        if total_written > max_bytes:
                            raise AppError(400, "UNSAFE_ARCHIVE", "压缩包解压总大小超过 200MB 安全上限")
                        dst.write(chunk)
                extracted.append(target)
    except AppError:
        shutil.rmtree(dest_root, ignore_errors=True)
        raise
    except Exception as exc:
        shutil.rmtree(dest_root, ignore_errors=True)
        raise AppError(400, "UNSAFE_ARCHIVE", f"解压失败: {exc}") from exc

    return extracted
