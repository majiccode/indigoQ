"""Speech transcription wrapper: extracts audio via ffmpeg then transcribes with faster-whisper."""

from __future__ import annotations

import base64
import os
import shutil
import subprocess
import tempfile
from pathlib import Path
from typing import Optional

from fastapi import APIRouter, HTTPException
from pydantic import Field

from .models import ApiModel
from .store import GraphStore

router = APIRouter(prefix="/api/studio")

MAX_FILE_BYTES = 100_000_000
DEFAULT_TIMEOUT_SECONDS = 600


class TranscribeRequest(ApiModel):
    input: str = Field(min_length=1)
    language: str | None = Field(default=None, max_length=16)


class TranscribeResult(ApiModel):
    text: str
    mimeType: str
    name: str
    size: int


def _make_decode_input(store: Optional[GraphStore]):
    def _decode_input(data_url: str) -> tuple[str, bytes]:
        # Accept backend file references directly (avoids base64 round-trip through frontend)
        if data_url.startswith("/api/files/") and store is not None:
            entry = store.find_entry_by_reference(data_url)
            if entry is None:
                raise HTTPException(404, f"File reference not found: {data_url}")
            raw = store.read_file(entry)
            if not raw:
                raise HTTPException(422, "Input file is empty")
            if len(raw) > MAX_FILE_BYTES:
                raise HTTPException(413, "Input file exceeds the 100 MB limit")
            return entry.mimeType, raw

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

    return _decode_input


def _ffmpeg_available() -> str:
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        raise HTTPException(503, "FFmpeg is not installed on this host.")
    return ffmpeg


def _whisper_model():
    try:
        from faster_whisper import WhisperModel
    except ImportError as error:
        raise HTTPException(503, "faster-whisper is not installed on this host.") from error
    try:
        return WhisperModel("small", device="cpu", compute_type="int8")
    except Exception as error:  # noqa: BLE001
        raise HTTPException(503, f"faster-whisper model failed to load: {error}") from error


def _extract_audio(ffmpeg: str, input_path: Path, wav_path: Path) -> None:
    env = dict(os.environ)
    env["LC_ALL"] = env.get("LC_ALL", "C.UTF-8")
    env["LANG"] = env.get("LANG", "C.UTF-8")
    process = subprocess.run(
        [
            ffmpeg, "-y", "-hide_banner", "-loglevel", "error",
            "-i", str(input_path),
            "-vn", "-acodec", "pcm_s16le", "-ar", "16000", "-ac", "1",
            str(wav_path),
        ],
        capture_output=True,
        text=True,
        env=env,
        timeout=DEFAULT_TIMEOUT_SECONDS,
    )
    if process.returncode != 0 or not wav_path.is_file():
        detail = process.stderr.strip()[-4000:]
        raise HTTPException(500, detail or f"FFmpeg audio extraction failed (exit {process.returncode})")


def create_router(store: Optional[GraphStore] = None) -> APIRouter:
    decode_input = _make_decode_input(store)

    @router.post("/transcribe")
    def transcribe_media(request: TranscribeRequest) -> TranscribeResult:
        mime_type, raw = decode_input(request.input)
        ffmpeg = _ffmpeg_available()
        model = _whisper_model()

        root = Path(tempfile.mkdtemp(prefix="indigoq-transcribe-"))
        try:
            input_path = root / "input"
            input_path.write_bytes(raw)
            wav_path = root / "audio.wav"
            _extract_audio(ffmpeg, input_path, wav_path)

            segments, _info = model.transcribe(str(wav_path), language=request.language)
            text = "".join(segment.text for segment in segments)

            return TranscribeResult(
                text=text,
                mimeType=mime_type,
                name=input_path.name,
                size=len(raw),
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

    return router


router = APIRouter(prefix="/api/studio")
