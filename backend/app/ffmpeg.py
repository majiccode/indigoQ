"""FFmpeg wrapper: extract audio, convert formats, and trim media clips."""

from __future__ import annotations

import base64
import os
import shutil
import signal
import subprocess
import tempfile
from pathlib import Path
from typing import Literal

from fastapi import APIRouter, HTTPException
from pydantic import Field

from .models import ApiModel

router = APIRouter(prefix="/api/studio")

MAX_FILE_BYTES = 100_000_000
DEFAULT_TIMEOUT_SECONDS = 300

AUDIO_CODECS: dict[str, str] = {
    "mp3": "libmp3lame",
    "wav": "pcm_s16le",
    "aac": "aac",
    "ogg": "libvorbis",
    "flac": "flac",
}

VIDEO_CODECS: dict[str, tuple[str, str]] = {
    "mp4": ("libx264", "aac"),
    "webm": ("libvpx-vp9", "libvorbis"),
    "mkv": ("libx264", "aac"),
}

OUTPUT_MIME: dict[str, str] = {
    "mp3": "audio/mpeg",
    "wav": "audio/wav",
    "aac": "audio/aac",
    "ogg": "audio/ogg",
    "flac": "audio/flac",
    "mp4": "video/mp4",
    "webm": "video/webm",
    "mkv": "video/x-matroska",
}

AUDIO_OPERATIONS = {"extract-audio", "convert-audio"}
VIDEO_OPERATIONS = {"convert-video", "trim"}


class FfmpegRequest(ApiModel):
    input: str = Field(min_length=1)
    operation: Literal["extract-audio", "convert-audio", "convert-video", "trim"]
    outputFormat: str = Field(min_length=1, max_length=16)
    startSeconds: float | None = Field(default=None, ge=0)
    durationSeconds: float | None = Field(default=None, gt=0)
    sampleRate: int | None = Field(default=None, ge=8000, le=192_000)
    bitrate: str | None = Field(default=None, max_length=16)


class FfmpegResult(ApiModel):
    dataUrl: str
    mimeType: str
    name: str
    size: int


def _terminate(process: subprocess.Popen[bytes]) -> None:
    try:
        if os.name == "nt":
            process.kill()
        else:
            os.killpg(os.getpgid(process.pid), signal.SIGKILL)
    except (OSError, ProcessLookupError):
        pass


def _environment(workdir: Path) -> dict[str, str]:
    tmpdir = workdir / "tmp"
    tmpdir.mkdir(parents=True, exist_ok=True)
    env = {
        "HOME": str(workdir),
        "TMPDIR": str(tmpdir),
        "TEMP": str(tmpdir),
        "TMP": str(tmpdir),
        "PATH": os.environ.get("PATH", ""),
        "LANG": os.environ.get("LANG", "C.UTF-8"),
        "LC_ALL": os.environ.get("LC_ALL", "C.UTF-8"),
    }
    for key in ("SYSTEMROOT", "WINDIR", "LD_LIBRARY_PATH", "DYLD_LIBRARY_PATH"):
        if os.environ.get(key):
            env[key] = os.environ[key]
    return env


def _decode_input(data_url: str) -> tuple[str, bytes]:
    header, separator, payload = data_url.partition(",")
    if not separator or not header.startswith("data:") or ";base64" not in header:
        raise HTTPException(422, "Input must be a base64 data URL")
    mime_type = header[len("data:") : header.index(";")]
    try:
        raw = base64.b64decode(payload, validate=True)
    except ValueError as error:
        raise HTTPException(422, "Input data URL is not valid base64") from error
    if not raw:
        raise HTTPException(422, "Input file is empty")
    if len(raw) > MAX_FILE_BYTES:
        raise HTTPException(413, "Input file exceeds the 100 MB limit")
    return mime_type, raw


def _output_name(operation: str, output_format: str) -> str:
    label = operation.replace("-", " ")
    return f"{label}.{output_format}"


def _build_command(
    ffmpeg: str,
    operation: str,
    output_format: str,
    input_path: Path,
    output_path: Path,
    request: FfmpegRequest,
) -> list[str]:
    command = [ffmpeg, "-y", "-hide_banner", "-loglevel", "error"]
    if request.startSeconds is not None:
        command += ["-ss", str(request.startSeconds)]
    command += ["-i", str(input_path)]

    if operation in AUDIO_OPERATIONS:
        if output_format not in AUDIO_CODECS:
            raise HTTPException(422, f"Output format {output_format} is not supported for audio")
        command += ["-vn", "-acodec", AUDIO_CODECS[output_format]]
        if request.sampleRate is not None:
            command += ["-ar", str(request.sampleRate)]
        if request.bitrate:
            command += ["-b:a", request.bitrate]
    elif operation in VIDEO_OPERATIONS:
        if output_format not in VIDEO_CODECS:
            raise HTTPException(
                422, f"Output format {output_format} is not supported for video conversion/trim"
            )
        if operation == "trim":
            command += ["-c", "copy"]
            if request.durationSeconds is not None:
                command += ["-t", str(request.durationSeconds)]
        else:
            video_codec, audio_codec = VIDEO_CODECS[output_format]
            command += ["-c:v", video_codec, "-preset", "fast", "-c:a", audio_codec]
            if request.durationSeconds is not None:
                command += ["-t", str(request.durationSeconds)]
    else:
        raise HTTPException(422, f"Unknown operation {operation}")

    command += ["-movflags", "+faststart", str(output_path)]
    return command


@router.post("/ffmpeg")
def transcode_media(request: FfmpegRequest) -> FfmpegResult:
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        raise HTTPException(503, "FFmpeg is not installed on this host.")

    mime_type, raw = _decode_input(request.input)
    output_format = request.outputFormat.lower()

    root = Path(tempfile.mkdtemp(prefix="indigoq-ffmpeg-"))
    try:
        input_path = root / "input"
        input_path.write_bytes(raw)
        output_path = root / f"output.{output_format}"

        command = _build_command(
            ffmpeg, request.operation, output_format, input_path, output_path, request
        )

        env = _environment(root)
        process = subprocess.Popen(
            command,
            cwd=root,
            env=env,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            start_new_session=os.name != "nt",
        )
        try:
            _stdout, stderr = process.communicate(timeout=DEFAULT_TIMEOUT_SECONDS)
        except subprocess.TimeoutExpired as error:
            _terminate(process)
            _stdout, stderr = process.communicate()
            raise HTTPException(
                408, f"FFmpeg timed out after {DEFAULT_TIMEOUT_SECONDS:g} seconds"
            ) from error

        if process.returncode != 0 or not output_path.is_file():
            detail = stderr.decode("utf-8", errors="replace").strip()[-4000:]
            raise HTTPException(
                500, detail or f"FFmpeg failed (exit {process.returncode})"
            )

        output_bytes = output_path.read_bytes()
        if len(output_bytes) > MAX_FILE_BYTES:
            raise HTTPException(413, "Output file exceeds the 100 MB limit")

        encoded = base64.b64encode(output_bytes).decode("ascii")
        return FfmpegResult(
            dataUrl=f"data:{OUTPUT_MIME[output_format]};base64,{encoded}",
            mimeType=OUTPUT_MIME[output_format],
            name=_output_name(request.operation, output_format),
            size=len(output_bytes),
        )
    finally:
        for child in root.iterdir():
            try:
                child.unlink()
            except OSError:
                pass
        try:
            root.rmdir()
        except OSError:
            pass
