"""Tests for the FFmpeg transcoder endpoint."""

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


def test_ffmpeg_convert_audio_wav_to_mp3(tmp_path: Path) -> None:
    client = TestClient(create_app(tmp_path / "graph.json"))
    response = client.post(
        "/api/studio/ffmpeg",
        json={
            "input": _data_url(_sine_wav(), "audio/wav"),
            "operation": "convert-audio",
            "outputFormat": "mp3",
        },
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["mimeType"] == "audio/mpeg"
    assert body["size"] > 0
    assert body["dataUrl"].startswith("data:audio/mpeg;base64,")
    assert base64.b64decode(body["dataUrl"].split(",", 1)[1])


def test_ffmpeg_extract_audio(tmp_path: Path) -> None:
    client = TestClient(create_app(tmp_path / "graph.json"))
    response = client.post(
        "/api/studio/ffmpeg",
        json={
            "input": _data_url(_sine_wav(), "audio/wav"),
            "operation": "extract-audio",
            "outputFormat": "flac",
        },
    )
    assert response.status_code == 200, response.text
    assert response.json()["mimeType"] == "audio/flac"


def test_ffmpeg_unsupported_audio_format(tmp_path: Path) -> None:
    client = TestClient(create_app(tmp_path / "graph.json"))
    response = client.post(
        "/api/studio/ffmpeg",
        json={
            "input": _data_url(_sine_wav(), "audio/wav"),
            "operation": "convert-audio",
            "outputFormat": "xyz",
        },
    )
    assert response.status_code == 422, response.text


def test_ffmpeg_invalid_input(tmp_path: Path) -> None:
    client = TestClient(create_app(tmp_path / "graph.json"))
    response = client.post(
        "/api/studio/ffmpeg",
        json={
            "input": "data:audio/wav;base64,not-valid-base64!!!",
            "operation": "convert-audio",
            "outputFormat": "mp3",
        },
    )
    assert response.status_code == 422, response.text


def test_ffmpeg_not_installed(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    import app.ffmpeg as ffmpeg_module

    monkeypatch.setattr(ffmpeg_module.shutil, "which", lambda name: None)
    client = TestClient(create_app(tmp_path / "graph.json"))
    response = client.post(
        "/api/studio/ffmpeg",
        json={
            "input": _data_url(_sine_wav(), "audio/wav"),
            "operation": "convert-audio",
            "outputFormat": "mp3",
        },
    )
    assert response.status_code == 503, response.text
    assert "ffmpeg" in response.json()["detail"].lower()
