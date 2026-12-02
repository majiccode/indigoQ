"""OCR wrapper: extract text and bounding boxes from images and scanned PDFs via tesseract."""

from __future__ import annotations

import base64
import os
import shutil
import subprocess
import tempfile
from pathlib import Path
from typing import Literal

from fastapi import APIRouter, HTTPException
from pydantic import Field

from .models import ApiModel
from .store import GraphStore

router = APIRouter(prefix="/api/studio")

MAX_FILE_BYTES = 100_000_000
DEFAULT_TIMEOUT_SECONDS = 300
PDF_DPI = 200


class OcrRequest(ApiModel):
    input: str = Field(min_length=1)
    operation: Literal["ocr-image", "ocr-pdf"] = "ocr-image"
    language: str = Field(default="eng", max_length=32)
    psm: Literal[3, 4, 6, 11, 12] | None = Field(
        default=None, description="Tesseract page segmentation mode"
    )


class OcrWord(ApiModel):
    text: str
    left: int
    top: int
    width: int
    height: int
    conf: float


class OcrResult(ApiModel):
    text: str
    words: list[OcrWord] = Field(default_factory=list, max_length=100_000)
    mimeType: str
    name: str
    size: int


def _make_decode_input(store: GraphStore | None):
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


def _tesseract_available() -> str:
    tesseract = shutil.which("tesseract")
    if not tesseract:
        raise HTTPException(503, "Tesseract OCR is not installed on this host.")
    return tesseract


def _pdftoppm_available() -> str:
    pdftoppm = shutil.which("pdftoppm")
    if not pdftoppm:
        raise HTTPException(503, "poppler-utils (pdftoppm) is not installed on this host.")
    return pdftoppm


def _run_tesseract(
    tesseract: str, image_path: Path, language: str, psm: int | None
) -> tuple[str, list[dict]]:
    command = [tesseract, str(image_path), "stdout", "-l", language, "tsv"]
    if psm is not None:
        command += ["--psm", str(psm)]
    env = dict(os.environ)
    env["LC_ALL"] = env.get("LC_ALL", "C.UTF-8")
    env["LANG"] = env.get("LANG", "C.UTF-8")
    process = subprocess.run(
        command, capture_output=True, text=True, timeout=DEFAULT_TIMEOUT_SECONDS, env=env
    )
    if process.returncode != 0:
        detail = process.stderr.strip()[-4000:]
        raise HTTPException(500, detail or f"Tesseract failed (exit {process.returncode})")
    return _parse_tsv(process.stdout)


def _parse_tsv(output: str) -> tuple[str, list[dict]]:
    lines = output.splitlines()
    if not lines:
        return "", []
    header = lines[0].split("\t")
    try:
        text_idx = header.index("text")
        left_idx = header.index("left")
        top_idx = header.index("top")
        width_idx = header.index("width")
        height_idx = header.index("height")
        conf_idx = header.index("conf")
    except ValueError:
        return output, []
    words: list[dict] = []
    text_parts: list[str] = []
    for line in lines[1:]:
        fields = line.split("\t")
        if len(fields) <= max(text_idx, left_idx, top_idx, width_idx, height_idx, conf_idx):
            continue
        text_value = fields[text_idx].strip()
        try:
            conf = float(fields[conf_idx])
        except ValueError:
            conf = 0.0
        if conf < 0 or not text_value:
            continue
        words.append({
            "text": text_value,
            "left": int(fields[left_idx]),
            "top": int(fields[top_idx]),
            "width": int(fields[width_idx]),
            "height": int(fields[height_idx]),
            "conf": conf,
        })
        text_parts.append(text_value)
    text = " ".join(text_parts)
    return text, words


def _convert_pdf_to_images(pdftoppm: str, pdf_path: Path, out_dir: Path) -> list[Path]:
    images: list[Path] = []
    page = 1
    while True:
        stem = f"page-{page:04d}"
        image_path = out_dir / f"{stem}.png"
        result = subprocess.run(
            [
                pdftoppm,
                "-png",
                "-r",
                str(PDF_DPI),
                "-f",
                str(page),
                "-l",
                str(page),
                str(pdf_path),
                str(out_dir / stem),
            ],
            capture_output=True,
            text=True,
            timeout=DEFAULT_TIMEOUT_SECONDS,
        )
        if result.returncode != 0 or not image_path.is_file():
            if page == 1:
                detail = result.stderr.strip()[-4000:]
                raise HTTPException(500, detail or f"pdftoppm failed (exit {result.returncode})")
            break
        images.append(image_path)
        page += 1
    if not images:
        raise HTTPException(422, "No renderable pages found in PDF")
    return images


def create_router(store: GraphStore | None = None) -> APIRouter:
    decode_input = _make_decode_input(store)

    @router.post("/ocr")
    def ocr_media(request: OcrRequest) -> OcrResult:
        mime_type, raw = decode_input(request.input)
        root = Path(tempfile.mkdtemp(prefix="indigoq-ocr-"))
        try:
            input_path = root / "input"
            input_path.write_bytes(raw)
            tesseract = _tesseract_available()

            if request.operation == "ocr-pdf" or mime_type == "application/pdf":
                pdftoppm = _pdftoppm_available()
                images = _convert_pdf_to_images(pdftoppm, input_path, root)
                all_words: list[dict] = []
                all_text: list[str] = []
                for index, image_path in enumerate(images):
                    text, words = _run_tesseract(
                        tesseract, image_path, request.language, request.psm
                    )
                    if text:
                        all_text.append(text)
                    for word in words:
                        all_words.append({
                            "text": word["text"],
                            "left": word["left"],
                            "top": word["top"],
                            "width": word["width"],
                            "height": word["height"],
                            "conf": word["conf"],
                        })
                    if index < len(images) - 1:
                        all_text.append("\f")
                    image_path.unlink(missing_ok=True)
                extracted_text = "\n".join(all_text)
            else:
                text, all_words = _run_tesseract(
                    tesseract, input_path, request.language, request.psm
                )
                extracted_text = text

            return OcrResult(
                text=extracted_text,
                words=[OcrWord(**word) for word in all_words],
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
