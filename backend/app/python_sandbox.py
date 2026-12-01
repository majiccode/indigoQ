"""HTTP surface for the Python Sandbox workspace.

Each request runs in a fresh temporary directory and a separate interpreter
process. The sandbox is intended for local, trusted use: it applies resource
limits and best-effort audit hooks, but it is not a hardened multi-tenant jail.
"""

from __future__ import annotations

import base64
import json
import os
import shutil
import signal
import subprocess
import sys
import tempfile
from pathlib import Path

from fastapi import APIRouter, HTTPException
from pydantic import Field

from .models import ApiModel

router = APIRouter(prefix="/api/studio")

MAX_TEXT_BYTES = 2_000_000
MAX_FILE_BYTES = 8_000_000
MAX_TOTAL_FILE_BYTES = 24_000_000


class SandboxText(ApiModel):
    name: str = Field(default="text", max_length=255)
    text: str = Field(default="", max_length=2_000_000)


class SandboxTable(ApiModel):
    name: str = Field(default="table", max_length=255)
    columns: list[str] = Field(default_factory=list, max_length=100)
    rows: list[list[str]] = Field(default_factory=list, max_length=10_000)


class SandboxFile(ApiModel):
    name: str = Field(default="file", max_length=255)
    mimeType: str = Field(default="application/octet-stream", max_length=120)
    data: str = Field(default="", max_length=12_000_000)


class SandboxInputs(ApiModel):
    texts: list[SandboxText] = Field(default_factory=list, max_length=50)
    tables: list[SandboxTable] = Field(default_factory=list, max_length=20)
    files: list[SandboxFile] = Field(default_factory=list, max_length=20)
    controls: dict[str, str | int | float | bool] = Field(default_factory=dict, max_length=100)


class PythonRunRequest(ApiModel):
    code: str = Field(default="", max_length=200_000)
    timeout: float = Field(default=8, ge=1, le=20)
    inputs: SandboxInputs = Field(default_factory=SandboxInputs)


def _safe_name(name: str, fallback: str, used: set[str]) -> str:
    cleaned = "".join(
        character if character.isalnum() or character in "._-" else "_" for character in name
    )
    cleaned = cleaned.strip("._-") or fallback
    stem = cleaned
    counter = 1
    while cleaned in used:
        counter += 1
        cleaned = f"{stem}-{counter}"
    used.add(cleaned)
    return cleaned


def _write_inputs(
    directory: Path, inputs: SandboxInputs
) -> tuple[list[dict], list[dict], list[dict]]:
    texts = [{"name": item.name, "text": item.text} for item in inputs.texts]
    tables = [
        {"name": item.name, "columns": item.columns, "rows": item.rows} for item in inputs.tables
    ]
    files_dir = directory / "inputs"
    files_dir.mkdir(parents=True, exist_ok=True)
    used: set[str] = set()
    files: list[dict] = []
    total = 0
    for item in inputs.files:
        try:
            raw = base64.b64decode(item.data, validate=True)
        except ValueError as error:
            raise HTTPException(422, f"Input file {item.name} is not valid base64") from error
        total += len(raw)
        if len(raw) > MAX_FILE_BYTES:
            raise HTTPException(413, f"Input file {item.name} exceeds the 8 MB limit")
        if total > MAX_TOTAL_FILE_BYTES:
            raise HTTPException(413, "Connected input files exceed the 24 MB total limit")
        name = _safe_name(item.name, "input", used)
        path = files_dir / name
        path.write_bytes(raw)
        files.append(
            {
                "name": item.name,
                "path": str(path),
                "mimeType": item.mimeType,
                "size": len(raw),
            }
        )
    return texts, tables, files


def _command(job_path: Path, env: dict[str, str]) -> list[str]:
    if getattr(sys, "frozen", False):
        env["INDIGOQ_SANDBOX_JOB"] = str(job_path)
        return [sys.executable]
    return [sys.executable, "-I", str(Path(__file__).with_name("sandbox_runner.py")), str(job_path)]


def _environment(workdir: Path) -> dict[str, str]:
    tmpdir = workdir / "tmp"
    tmpdir.mkdir(parents=True, exist_ok=True)
    env = {
        "HOME": str(workdir),
        "TMPDIR": str(tmpdir),
        "TEMP": str(tmpdir),
        "TMP": str(tmpdir),
        "MPLCONFIGDIR": str(workdir / ".matplotlib"),
        "MPLBACKEND": "Agg",
        "PYTHONDONTWRITEBYTECODE": "1",
        "PYTHONHASHSEED": "0",
        "PATH": os.environ.get("PATH", ""),
        "LANG": os.environ.get("LANG", "C.UTF-8"),
        "LC_ALL": os.environ.get("LC_ALL", "C.UTF-8"),
    }
    for key in ("SYSTEMROOT", "WINDIR", "LD_LIBRARY_PATH", "DYLD_LIBRARY_PATH", "VIRTUAL_ENV"):
        if os.environ.get(key):
            env[key] = os.environ[key]
    return env


def _terminate(process: subprocess.Popen[bytes]) -> None:
    try:
        if sys.platform == "win32":
            process.kill()
        else:
            os.killpg(os.getpgid(process.pid), signal.SIGKILL)
    except (OSError, ProcessLookupError):
        pass


@router.post("/python")
def run_python(request: PythonRunRequest) -> dict:
    if sum(len(item.text) for item in request.inputs.texts) > MAX_TEXT_BYTES:
        raise HTTPException(413, "Connected text inputs exceed the 2 MB limit")

    root = Path(tempfile.mkdtemp(prefix="indigoq-python-"))
    workdir = root / "work"
    workdir.mkdir()
    result_path = root / "result.json"
    try:
        texts, tables, files = _write_inputs(root, request.inputs)
        job = {
            "code": request.code,
            "timeout": request.timeout,
            "workdir": str(workdir),
            "result": str(result_path),
            "inputs": {
                "texts": texts,
                "tables": tables,
                "files": files,
                "controls": request.inputs.controls,
            },
        }
        job_path = root / "job.json"
        job_path.write_text(json.dumps(job), encoding="utf-8")
        env = _environment(workdir)
        command = _command(job_path, env)
        process = subprocess.Popen(
            command,
            cwd=workdir,
            env=env,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            start_new_session=sys.platform != "win32",
        )
        try:
            _stdout, stderr = process.communicate(timeout=request.timeout + 3)
        except subprocess.TimeoutExpired as error:
            _terminate(process)
            _stdout, stderr = process.communicate()
            raise HTTPException(
                408, f"Python sandbox timed out after {request.timeout:g} seconds"
            ) from error
        if not result_path.is_file():
            detail = stderr.decode("utf-8", errors="replace").strip()[-4000:]
            raise HTTPException(500, detail or "Python sandbox did not produce a result")
        try:
            return json.loads(result_path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError) as error:
            raise HTTPException(500, "Python sandbox returned an invalid result") from error
    finally:
        shutil.rmtree(root, ignore_errors=True)
