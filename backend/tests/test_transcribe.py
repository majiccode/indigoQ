"""Tests for the transcription endpoint."""

from __future__ import annotations

import base64
import io
import wave
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.main import create_app


def _sine_wav() -> bytes:
    buffer = io.BytesIO()
    with wave.open(buffer, "wb") as wav:
        wav.setnchannels(1)
        wav.setsampwidth(2)
        wav.setframerate(8000)
        wav.writeframes(b"\x00\x00" * 8000)
    return buffer.getvalue()


def _data_url(raw: bytes, mime_type: str) -> str:
    return f"data:{mime_type};base64," + base64.b64encode(raw).decode("ascii")


class _FakeSegment:
    def __init__(self, text: str):
        self.text = text


class _FakeModel:
    def transcribe(self, audio_path, language=None):
        return iter([_FakeSegment("hello world")]), None


def test_transcribe_endpoint(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    import app.transcribe as transcribe_module

    monkeypatch.setattr(transcribe_module, "_whisper_model", lambda: _FakeModel())
    client = TestClient(create_app(tmp_path / "graph.json"))
    response = client.post(
        "/api/studio/transcribe",
        json={
            "input": _data_url(_sine_wav(), "audio/wav"),
            "language": "en",
        },
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert "hello world" in body["text"]
    assert body["mimeType"] == "audio/wav"


def test_transcribe_invalid_input(tmp_path: Path) -> None:
    client = TestClient(create_app(tmp_path / "graph.json"))
    response = client.post(
        "/api/studio/transcribe",
        json={
            "input": "data:audio/wav;base64,not-valid-base64!!!",
            "language": "en",
        },
    )
    assert response.status_code == 422, response.text


def test_transcribe_ffmpeg_missing(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    import app.transcribe as transcribe_module

    monkeypatch.setattr(transcribe_module.shutil, "which", lambda name: None)
    client = TestClient(create_app(tmp_path / "graph.json"))
    response = client.post(
        "/api/studio/transcribe",
        json={
            "input": _data_url(_sine_wav(), "audio/wav"),
            "language": "en",
        },
    )
    assert response.status_code == 503, response.text
    assert "ffmpeg" in response.json()["detail"].lower()
