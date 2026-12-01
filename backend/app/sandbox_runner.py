"""Isolated process that executes Python for the Python Sandbox workspace.

The runner is deliberately a plain script so it can be started either with the
virtual environment interpreter (development) or by re-entering the frozen
launcher executable. It reads a job description, executes each ``# %%`` section,
captures text output and images, and writes a JSON result.
"""

from __future__ import annotations

import ast
import base64
import contextlib
import hashlib
import io
import json
import os
import re
import sys
import tempfile
import time
import traceback
from pathlib import Path
from typing import Any

SECTION_MARKER = re.compile(r"^\s*#\s*%%(.*)$")
IMAGE_SUFFIXES = {".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".svg"}
IMAGE_MIME = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
    ".webp": "image/webp",
    ".bmp": "image/bmp",
    ".svg": "image/svg+xml",
}
MAX_IMAGES = 24
MAX_IMAGE_BYTES = 4_000_000
MAX_TABLE_COLUMNS = 100
MAX_TABLE_ROWS = 10_000
BLOCKED_EVENTS = {
    "subprocess.Popen",
    "os.system",
    "os.exec",
    "os.posix_spawn",
    "os.spawn",
    "os.fork",
    "os.forkpty",
    "pty.spawn",
}
WRITE_EVENTS = {
    "os.remove",
    "os.rename",
    "os.rmdir",
    "os.mkdir",
    "os.chmod",
    "os.chown",
    "os.link",
    "os.symlink",
    "os.truncate",
    "shutil.copyfile",
    "shutil.copymode",
    "shutil.copystat",
    "shutil.move",
    "shutil.rmtree",
}


class Capture(io.TextIOBase):
    """A minimal text stream so libraries can detect stdout/stderr normally."""

    def __init__(self) -> None:
        self.parts: list[str] = []

    def writable(self) -> bool:
        return True

    def write(self, value: str) -> int:
        text = str(value)
        self.parts.append(text)
        return len(text)

    def flush(self) -> None:
        return None

    def getvalue(self) -> str:
        return "".join(self.parts)


def _default_title(index: int) -> str:
    return "Code" if index == 0 else f"Section {index + 1}"


def split_sections(code: str) -> list[tuple[str, str]]:
    sections: list[tuple[str, str]] = []
    title: str | None = None
    buffer: list[str] = []
    for line in code.splitlines(keepends=True):
        match = SECTION_MARKER.match(line.rstrip("\r\n"))
        if match:
            body = "".join(buffer)
            if body.strip():
                sections.append((title or _default_title(len(sections)), body))
            title = match.group(1).strip() or f"Section {len(sections) + 1}"
            buffer = []
        else:
            buffer.append(line)
    body = "".join(buffer)
    if body.strip():
        sections.append((title or _default_title(len(sections)), body))
    return sections or [("Code", code)]


def _within(path: str | os.PathLike[str], root: Path) -> bool:
    try:
        resolved = Path(path).resolve()
    except (OSError, ValueError):
        return False
    return resolved == root or root in resolved.parents


def install_guard(workdir: Path, result_path: Path) -> None:
    """Best-effort restrictions for a local, single-user sandbox."""

    allow_write = {workdir.resolve(), (workdir / "tmp").resolve(), result_path.resolve()}

    def guard(event: str, args: tuple[Any, ...]) -> None:
        if event in BLOCKED_EVENTS:
            raise PermissionError(f"{event} is disabled in the Python sandbox")
        if event.startswith("socket."):
            raise PermissionError("Network access is disabled in the Python sandbox")
        if event == "open":
            path = args[0] if args else ""
            mode = str(args[1]) if len(args) > 1 else ""
            flags = args[2] if len(args) > 2 and isinstance(args[2], int) else 0
            writing = any(character in mode for character in "wax+") or bool(
                flags & (os.O_WRONLY | os.O_RDWR | os.O_CREAT | os.O_TRUNC | os.O_APPEND)
            )
            if writing and not isinstance(path, int):
                if not any(_within(path, root) for root in allow_write):
                    raise PermissionError("Writing outside the sandbox workspace is disabled")
        if event in WRITE_EVENTS:
            for value in args[:2]:
                if isinstance(value, (str, os.PathLike)) and not any(
                    _within(value, root) for root in allow_write
                ):
                    raise PermissionError("Changing files outside the sandbox is disabled")

    sys.addaudithook(guard)


def apply_limits(timeout: float) -> None:
    try:
        import resource

        seconds = int(max(1, timeout))
        resource.setrlimit(resource.RLIMIT_CPU, (seconds + 1, seconds + 2))
        resource.setrlimit(resource.RLIMIT_FSIZE, (32_000_000, 32_000_000))
        if sys.platform != "darwin":
            resource.setrlimit(resource.RLIMIT_AS, (1_500_000_000, 1_500_000_000))
    except (ImportError, OSError, ValueError):
        pass


def table_from_value(value: Any) -> dict[str, Any] | None:
    if value is None:
        return None

    def finish(columns: list[Any], rows: list[Any]) -> dict[str, Any] | None:
        clean_columns = [str(column) for column in columns]
        if not clean_columns or len(clean_columns) > MAX_TABLE_COLUMNS:
            return None
        clean_rows: list[list[str]] = []
        for row in rows[:MAX_TABLE_ROWS]:
            cells = list(row)[: len(clean_columns)]
            clean_rows.append(["" if cell is None else str(cell) for cell in cells])
        return {"columns": clean_columns, "rows": clean_rows}

    if isinstance(value, dict):
        if "columns" in value and "rows" in value:
            try:
                return finish(list(value["columns"]), list(value["rows"]))
            except TypeError:
                return None
        keys = list(value)
        if keys and all(isinstance(value[key], (list, tuple)) for key in keys):
            length = min(len(value[key]) for key in keys)
            return finish(keys, [[value[key][index] for key in keys] for index in range(length)])
    to_dict = getattr(value, "to_dict", None)
    if callable(to_dict):
        try:
            records = to_dict(orient="records")
        except TypeError:
            records = to_dict()
        if isinstance(records, list) and records and all(isinstance(row, dict) for row in records):
            return table_from_value(records)
    if isinstance(value, list) and value:
        if all(isinstance(row, dict) for row in value):
            columns: list[str] = []
            for row in value:
                for key in row:
                    if str(key) not in columns:
                        columns.append(str(key))
            return finish(columns, [[row.get(column, "") for column in columns] for row in value])
        if all(isinstance(row, (list, tuple)) for row in value):
            rows = [list(row) for row in value]
            header = rows[0] if rows and all(isinstance(cell, str) for cell in rows[0]) else None
            if header and any(
                not isinstance(cell, str) for row in rows[1:] for cell in row
            ):
                return finish(header, rows[1:])
            width = max(len(row) for row in rows)
            return finish([f"col{index + 1}" for index in range(width)], rows)
    return None


def _image_size(data: bytes) -> int:
    return len(data)


def collect_images(
    namespace: dict[str, Any], workdir: Path, seen: set[str]
) -> list[dict[str, Any]]:
    images: list[dict[str, Any]] = []

    def add(data: bytes, name: str, mime: str) -> None:
        if not data or len(data) > MAX_IMAGE_BYTES or len(images) >= MAX_IMAGES:
            return
        digest = hashlib.sha1(data).hexdigest()
        if digest in seen:
            return
        seen.add(digest)
        images.append(
            {
                "name": name,
                "mimeType": mime,
                "size": _image_size(data),
                "dataUrl": f"data:{mime};base64," + base64.b64encode(data).decode("ascii"),
            }
        )

    if any(name == "matplotlib" or name.startswith("matplotlib.") for name in sys.modules):
        try:
            import matplotlib

            matplotlib.use("Agg", force=True)
            import matplotlib.pyplot as plt

            for number in list(plt.get_fignums()):
                figure = plt.figure(number)
                buffer = io.BytesIO()
                try:
                    figure.savefig(buffer, format="png", bbox_inches="tight", dpi=110)
                finally:
                    plt.close(figure)
                add(buffer.getvalue(), f"figure-{number}.png", "image/png")
        except Exception:
            pass

    for value in list(namespace.values()):
        module = type(value).__module__
        try:
            if module.startswith("matplotlib.figure") and hasattr(value, "savefig"):
                buffer = io.BytesIO()
                value.savefig(buffer, format="png", bbox_inches="tight", dpi=110)
                add(buffer.getvalue(), f"{type(value).__name__.lower()}.png", "image/png")
            elif module.startswith("PIL.") and module.endswith("Image") and hasattr(value, "save"):
                buffer = io.BytesIO()
                value.save(buffer, format="PNG")
                add(buffer.getvalue(), "pil-image.png", "image/png")
        except Exception:
            continue

    for path in sorted(workdir.rglob("*")):
        if not path.is_file() or path.suffix.lower() not in IMAGE_SUFFIXES:
            continue
        if {"inputs", "tmp", ".matplotlib"} & set(path.relative_to(workdir).parts):
            continue
        try:
            if path.stat().st_size > MAX_IMAGE_BYTES:
                continue
            mime = IMAGE_MIME.get(path.suffix.lower(), "application/octet-stream")
            add(path.read_bytes(), path.name, mime)
        except OSError:
            continue
    return images


def run_section(
    source: str, namespace: dict[str, Any], workdir: Path, seen: set[str]
) -> dict[str, Any]:
    started = time.monotonic()
    stdout, stderr = Capture(), Capture()
    result_value: Any = None
    error = False
    with contextlib.redirect_stdout(stdout), contextlib.redirect_stderr(stderr):
        try:
            tree = ast.parse(source, filename="<sandbox>")
            body = tree.body
            if body and isinstance(body[-1], ast.Expr):
                head = ast.Module(body=body[:-1], type_ignores=[])
                exec(compile(head, "<sandbox>", "exec"), namespace)
                expression = ast.Expression(body=body[-1].value)
                result_value = eval(compile(expression, "<sandbox>", "eval"), namespace)
                if result_value is not None:
                    rendered = result_value if isinstance(result_value, str) else repr(result_value)
                    if rendered:
                        print(rendered, file=sys.stdout)
            else:
                exec(compile(tree, "<sandbox>", "exec"), namespace)
        except SystemExit as exc:
            error = True
            print(f"SystemExit: {exc}", file=sys.stderr)
        except BaseException:
            error = True
            traceback.print_exc(file=sys.stderr)

    images = collect_images(namespace, workdir, seen)
    table = table_from_value(result_value) or table_from_value(namespace.get("result"))
    return {
        "stdout": stdout.getvalue(),
        "stderr": stderr.getvalue(),
        "images": images,
        "table": table,
        "error": error,
        "durationMs": round((time.monotonic() - started) * 1000),
    }


def build_namespace(job: dict[str, Any], workdir: Path) -> dict[str, Any]:
    inputs = job.get("inputs") or {}
    texts = inputs.get("texts") or []
    tables = inputs.get("tables") or []
    files = inputs.get("files") or []
    controls = inputs.get("controls") or {}

    def get_text(index: int = 0) -> str:
        return str(texts[index]["text"]) if 0 <= index < len(texts) else ""

    def get_table(index: int = 0) -> dict[str, Any] | None:
        return dict(tables[index]) if 0 <= index < len(tables) else None

    def get_records(index: int = 0) -> list[dict[str, str]]:
        table = get_table(index)
        if not table:
            return []
        columns = [str(column) for column in table.get("columns", [])]
        return [dict(zip(columns, row, strict=False)) for row in table.get("rows", [])]

    import builtins

    namespace: dict[str, Any] = {
        "__name__": "__main__",
        "__builtins__": builtins,
        "inputs": {"texts": texts, "tables": tables, "files": files, "controls": controls},
        "texts": texts,
        "tables": tables,
        "files": files,
        "controls": controls,
        "get_text": get_text,
        "get_table": get_table,
        "get_records": get_records,
        "workdir": str(workdir),
        "display": print,
    }
    return namespace


def main() -> None:
    if len(sys.argv) < 2:
        raise SystemExit("usage: sandbox_runner.py <job.json>")
    job_path = Path(sys.argv[1])
    job = json.loads(job_path.read_text(encoding="utf-8"))
    workdir = Path(job["workdir"])
    workdir.mkdir(parents=True, exist_ok=True)
    tmpdir = workdir / "tmp"
    tmpdir.mkdir(parents=True, exist_ok=True)
    os.chdir(workdir)
    os.environ["HOME"] = str(workdir)
    os.environ["TMPDIR"] = str(tmpdir)
    os.environ["MPLCONFIGDIR"] = str(workdir / ".matplotlib")
    os.environ["MPLBACKEND"] = "Agg"
    os.environ["PYTHONDONTWRITEBYTECODE"] = "1"
    sys.dont_write_bytecode = True
    tempfile.tempdir = str(tmpdir)
    apply_limits(float(job.get("timeout", 8)))
    install_guard(workdir, Path(job["result"]))

    sections = split_sections(str(job.get("code", "")))
    namespace = build_namespace(job, workdir)
    seen: set[str] = set()
    results: list[dict[str, Any]] = []
    final_table: dict[str, Any] | None = None
    stopped = False
    for title, source in sections:
        if stopped:
            results.append(
                {
                    "title": title,
                    "stdout": "",
                    "stderr": "Skipped because an earlier section failed.",
                    "images": [],
                    "table": None,
                    "error": True,
                    "durationMs": 0,
                }
            )
            continue
        outcome = run_section(source, namespace, workdir, seen)
        outcome["title"] = title
        results.append(outcome)
        if outcome["table"]:
            final_table = outcome["table"]
        if outcome["error"]:
            stopped = True

    payload = {
        "sections": results,
        "table": final_table,
        "stdout": "\n".join(section["stdout"] for section in results if section["stdout"]),
        "stderr": "\n".join(section["stderr"] for section in results if section["stderr"]),
        "error": any(section["error"] for section in results),
    }
    Path(job["result"]).write_text(json.dumps(payload), encoding="utf-8")


if __name__ == "__main__":
    main()
