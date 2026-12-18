import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
VENV_DIR = ROOT / ".venv"
VENV_PYTHON = VENV_DIR / "Scripts" / "python.exe"
DIST_OUT = ROOT / "dist" / "local_agent"
BUILD_DIR = ROOT / "build"

HIDDEN_IMPORTS = [
    "jieba",
    "jieba.analyse",
    "uvicorn.logging",
    "uvicorn.loops",
    "uvicorn.loops.auto",
    "uvicorn.loops.asyncio",
    "uvicorn.protocols",
    "uvicorn.protocols.http",
    "uvicorn.protocols.http.auto",
    "uvicorn.protocols.http.h11_impl",
    "uvicorn.protocols.http.httptools_impl",
    "uvicorn.protocols.websockets",
    "uvicorn.protocols.websockets.auto",
    "uvicorn.lifespan",
    "uvicorn.lifespan.on",
    "uvicorn.lifespan.off",
    "anyio._backends._asyncio",
    "multipart",
    "python_multipart",
    "sqlite_vec",
    "pypdfium2",
    "pypdfium2_raw",
    "cryptography.fernet",
    "win32com.client",
    "pythoncom",
]


def run(cmd: list[str], cwd: Path = ROOT) -> None:
    print(f"[build_sidecar] $ {' '.join(cmd)}", flush=True)
    subprocess.run(cmd, cwd=str(cwd), check=True)


def ensure_venv() -> Path:
    if not VENV_PYTHON.exists():
        run([sys.executable, "-m", "venv", str(VENV_DIR)])

    uv_bin = shutil.which("uv")
    if uv_bin:
        run([uv_bin, "pip", "install", "--python", str(VENV_PYTHON), "-r", "requirements.txt", "pyinstaller>=6.11.0"])
    else:
        run([str(VENV_PYTHON), "-m", "pip", "install", "-r", "requirements.txt", "pyinstaller>=6.11.0"])
    return VENV_PYTHON


def build() -> None:
    python_bin = ensure_venv()
    mcp_path = ROOT / "dist" / "study_mcp.exe"
    mcp_path.unlink(missing_ok=True)
    if DIST_OUT.exists():
        shutil.rmtree(DIST_OUT)
    if BUILD_DIR.exists():
        shutil.rmtree(BUILD_DIR)

    cmd = [
        str(python_bin),
        "-m",
        "PyInstaller",
        "--noconfirm",
        "--clean",
        "--onedir",
        "--noconsole",
        "--name",
        "local_agent",
        "--distpath",
        str(ROOT / "dist"),
        "--workpath",
        str(BUILD_DIR),
        "--specpath",
        str(ROOT),
        "--collect-all",
        "sqlite_vec",
        "--collect-all",
        "winrt",
        "--collect-data",
        "jieba",
        "--add-data",
        str(ROOT / "jieba-LICENSE.txt") + ";licenses",
        "--collect-all",
        "pypdfium2",
        "--collect-all",
        "pypdfium2_raw",
        "--collect-all",
        "certifi",
        "--collect-data",
        "pptx",
        "--collect-data",
        "docx",
        "--exclude-module",
        "pytest",
        "--exclude-module",
        "tkinter",
    ]
    for mod in HIDDEN_IMPORTS:
        cmd.extend(["--hidden-import", mod])
    cmd.append("run_sidecar.py")

    run(cmd)
    run([str(python_bin), "-m", "PyInstaller", "--noconfirm", "--console", "--onefile",
         "--name", "study_mcp", "--workpath", str(BUILD_DIR / "mcp"),
         "--distpath", str(ROOT / "dist"), "study_mcp.py"])

    exe_path = DIST_OUT / "local_agent.exe"
    if not mcp_path.is_file() or not mcp_path.stat().st_size:
        raise FileNotFoundError(f"Expected MCP executable not found: {mcp_path}")
    if not exe_path.exists():
        raise FileNotFoundError(f"Expected sidecar executable not found: {exe_path}")
    print(f"[build_sidecar] Built sidecar successfully: {exe_path}", flush=True)


if __name__ == "__main__":
    build()
