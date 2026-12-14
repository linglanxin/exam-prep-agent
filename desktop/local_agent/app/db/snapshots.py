"""Offline, private rollback snapshots. Never restore over a live library."""
import hashlib
import json
import shutil
import sqlite3
from contextlib import closing
from pathlib import Path
from tempfile import TemporaryDirectory
from uuid import uuid4


def digest(path: Path) -> str:
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def _file(root: Path, name: str) -> Path:
    parts = name.split("/")
    if (name not in {"local_agent.db", ".fernet.key"} and
            (parts[0] != "subjects" or len(parts) < 4)):
        raise ValueError(f"Unexpected library file: {name}")
    if any(p in ("", ".", "..") or ":" in p or chr(92) in p for p in parts):
        raise ValueError(f"Unsafe library file: {name}")
    target = root.joinpath(*parts)
    if target.resolve() != target:
        raise ValueError(f"Linked library file: {name}")
    return target


def _check_db(db: sqlite3.Connection) -> None:
    if db.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
        raise ValueError("Database integrity check failed")
    if db.execute("PRAGMA foreign_key_check").fetchone():
        raise ValueError("Broken library references")


def _references(db: sqlite3.Connection) -> set[str]:
    names = set()
    for raw, preview in db.execute("SELECT raw_rel_path, preview_rel_path FROM materials"):
        names.update(filter(None, (raw, preview)))
    if any(col[1] == "figure_urls_json" for col in db.execute("PRAGMA table_info(exam_questions)")):
        for row in db.execute("SELECT figure_urls_json FROM exam_questions"):
            names.update(json.loads(row[0]))
    return {name.replace(chr(92), "/") for name in names}


def snapshot(root: Path, source: sqlite3.Connection) -> Path:
    """Run at startup, before any ingestion workers are registered."""
    parent = root / "rollback"
    if parent.resolve() != parent:
        raise ValueError("Invalid rollback directory")
    parent.mkdir(exist_ok=True)
    target = parent / uuid4().hex
    with TemporaryDirectory(dir=parent) as scratch:
        stage = Path(scratch) / "snapshot"
        stage.mkdir()
        db_file = stage / "local_agent.db"
        with closing(sqlite3.connect(db_file)) as db:
            source.backup(db)
            db.execute("PRAGMA journal_mode=DELETE")
            _check_db(db)
            names = _references(db)
        hashes = {"local_agent.db": digest(db_file)}
        missing = []
        if (root / ".fernet.key").exists():
            names.add(".fernet.key")
        for name in sorted(names):
            src = _file(root, name)
            if not src.exists():
                missing.append(name)
                continue
            dest = _file(stage, name)
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(src, dest)
            hashes[name] = digest(src)
            if digest(dest) != hashes[name]:
                raise ValueError(f"Backup mismatch: {name}")
        manifest = {"format": 1, "sha256": hashes, "missing": missing}
        (stage / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf8")
        stage.rename(target)
    return target


def restore(snapshot_dir: Path, destination: Path) -> None:
    """Recover to a new sibling directory only after verifying the entire snapshot."""
    root = snapshot_dir.resolve(strict=True)
    if destination.exists() or destination.is_symlink():
        raise FileExistsError(destination)
    manifest = json.loads((root / "manifest.json").read_text(encoding="utf8"))
    hashes = manifest["sha256"]
    if manifest["format"] != 1 or "local_agent.db" not in hashes:
        raise ValueError("Unknown snapshot format")
    with TemporaryDirectory(dir=destination.parent.resolve(strict=True)) as scratch:
        stage = Path(scratch) / "library"
        stage.mkdir()
        for name, expected in hashes.items():
            dest = _file(stage, name)
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(_file(root, name), dest)
            if digest(dest) != expected:
                raise ValueError(f"Restore mismatch: {name}")
        with closing(sqlite3.connect(stage / "local_agent.db")) as db:
            _check_db(db)
            if _references(db) - set(hashes) != set(manifest["missing"]):
                raise ValueError("Incomplete snapshot")
        stage.rename(destination)


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser(description="恢复到全新目录，禁止覆盖现有资料库")
    parser.add_argument("snapshot", type=Path)
    parser.add_argument("destination", type=Path)
    args = parser.parse_args()
    restore(args.snapshot, args.destination)
    print("恢复完成。请检查 manifest.json 的 missing 列表，原库缺失的文件无法从备份中恢复。")
