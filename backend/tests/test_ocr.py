"""Tests for the OCR text extraction endpoint."""

from __future__ import annotations

import base64
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.main import create_app


def _data_url(raw: bytes, mime_type: str) -> str:
    return f"data:{mime_type};base64," + base64.b64encode(raw).decode("ascii")


def _text_png(text: str = "Hello World") -> bytes:
    from PIL import Image, ImageDraw, ImageFont

    image = Image.new("RGB", (400, 100), "white")
    draw = ImageDraw.Draw(image)
    try:
        font = ImageFont.load_default()
    except Exception:
        font = None
    draw.text((10, 30), text, fill="black", font=font)
    from io import BytesIO

    buffer = BytesIO()
    image.save(buffer, format="PNG")
    return buffer.getvalue()


def test_ocr_image_extracts_text(tmp_path: Path) -> None:
    client = TestClient(create_app(tmp_path / "graph.json"))
    response = client.post(
        "/api/studio/ocr",
        json={
            "input": _data_url(_text_png("Hello World"), "image/png"),
            "operation": "ocr-image",
            "language": "eng",
        },
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert "Hello" in body["text"], body
    assert body["mimeType"] == "image/png"
    assert body["size"] > 0
    assert isinstance(body["words"], list)


def test_ocr_invalid_input(tmp_path: Path) -> None:
    client = TestClient(create_app(tmp_path / "graph.json"))
    response = client.post(
        "/api/studio/ocr",
        json={
            "input": "data:image/png;base64,not-valid-base64!!!",
            "operation": "ocr-image",
            "language": "eng",
        },
    )
    assert response.status_code == 422, response.text


def test_ocr_tesseract_not_installed(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    import app.ocr as ocr_module

    monkeypatch.setattr(ocr_module.shutil, "which", lambda name: None)
    client = TestClient(create_app(tmp_path / "graph.json"))
    response = client.post(
        "/api/studio/ocr",
        json={
            "input": _data_url(_text_png("Hello World"), "image/png"),
            "operation": "ocr-image",
            "language": "eng",
        },
    )
    assert response.status_code == 503, response.text
    assert "tesseract" in response.json()["detail"].lower()
