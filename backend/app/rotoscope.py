"""Rotoscope analysis: sample video frames and track silhouette polygons."""

from __future__ import annotations

import base64
import json
import math
import os
import select
import shutil
import signal
import subprocess
import tempfile
import time
from collections.abc import Iterable, Iterator
from pathlib import Path
from typing import Any, Literal

import numpy as np
from fastapi import APIRouter, HTTPException
from pydantic import Field

from .models import ApiModel

router = APIRouter(prefix="/api/studio")

MAX_FILE_BYTES = 100_000_000
ANALYSIS_TIMEOUT_SECONDS = 120
EXTRACTION_TIMEOUT_PER_SECOND = 2.0
MAX_COMPONENTS_PER_FRAME = 24
MAX_TRACKS = 24
PALETTE_SIZE = 12


class RotoscopeRequest(ApiModel):
    input: str = Field(min_length=1)
    start: float = Field(default=0, ge=0)
    end: float | None = Field(default=None, gt=0)
    sampleFps: float = Field(default=12, gt=0, le=30)
    maxEdge: int = Field(default=480, ge=120, le=960)
    sensitivity: float = Field(default=28, ge=1, le=120)
    simplification: float = Field(default=1.5, ge=0, le=10)
    minArea: float = Field(default=80, ge=1, le=100_000)
    mode: Literal["motion", "edges"] = "motion"
    stabilize: bool = True
    focusX: float = Field(default=0.5, ge=0, le=1)
    focusY: float = Field(default=0.52, ge=0, le=1)
    focusWidth: float = Field(default=0.4, ge=0.05, le=1)
    focusHeight: float = Field(default=0.9, ge=0.05, le=1)
    subjectThreshold: float = Field(default=0.8, ge=0.1, le=2.5)
    centerBias: float = Field(default=5.0, ge=0, le=20)


class RotoscopeDetectRequest(ApiModel):
    input: str = Field(min_length=1)
    time: float = Field(default=0, ge=0)
    maxEdge: int = Field(default=480, ge=120, le=960)
    sensitivity: float = Field(default=28, ge=1, le=120)
    simplification: float = Field(default=1.5, ge=0, le=10)
    minArea: float = Field(default=80, ge=1, le=100_000)
    mode: Literal["motion", "edges"] = "motion"
    focusX: float = Field(default=0.5, ge=0, le=1)
    focusY: float = Field(default=0.52, ge=0, le=1)
    focusWidth: float = Field(default=0.4, ge=0.05, le=1)
    focusHeight: float = Field(default=0.9, ge=0.05, le=1)
    subjectThreshold: float = Field(default=0.8, ge=0.1, le=2.5)
    centerBias: float = Field(default=5.0, ge=0, le=20)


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


def _decode_input(data_url: str) -> bytes:
    header, separator, payload = data_url.partition(",")
    if not separator or not header.startswith("data:") or ";base64" not in header:
        raise HTTPException(422, "Input must be a base64 data URL")
    try:
        raw = base64.b64decode(payload, validate=True)
    except ValueError as error:
        raise HTTPException(422, "Input data URL is not valid base64") from error
    if not raw:
        raise HTTPException(422, "Input video is empty")
    if len(raw) > MAX_FILE_BYTES:
        raise HTTPException(413, "Input video exceeds the 100 MB limit")
    return raw


def _probe_video(
    ffprobe: str, input_path: Path, root: Path, env: dict[str, str]
) -> tuple[int, int, float]:
    command = [
        ffprobe,
        "-v",
        "error",
        "-select_streams",
        "v:0",
        "-show_entries",
        "stream=width,height:format=duration",
        "-of",
        "json",
        str(input_path),
    ]
    try:
        result = subprocess.run(
            command,
            cwd=root,
            env=env,
            stdin=subprocess.DEVNULL,
            capture_output=True,
            timeout=30,
            check=False,
        )
    except subprocess.TimeoutExpired as error:
        raise HTTPException(408, "Reading video metadata timed out") from error
    if result.returncode != 0:
        detail = result.stderr.decode("utf-8", errors="replace").strip()[-1000:]
        raise HTTPException(422, detail or "Unable to read video metadata")
    try:
        data = json.loads(result.stdout.decode("utf-8"))
        stream = data["streams"][0]
        width = int(stream["width"])
        height = int(stream["height"])
        duration_value = data.get("format", {}).get("duration")
        duration = float(duration_value) if duration_value is not None else 0.0
    except (KeyError, IndexError, TypeError, ValueError, json.JSONDecodeError) as error:
        raise HTTPException(422, "Unable to read video dimensions or duration") from error
    if width <= 0 or height <= 0:
        raise HTTPException(422, "Video has invalid dimensions")
    if not math.isfinite(duration) or duration <= 0:
        raise HTTPException(422, "Video duration is missing or invalid")
    return width, height, duration


def _extract_frames(
    ffmpeg: str,
    input_path: Path,
    root: Path,
    env: dict[str, str],
    *,
    start: float,
    duration: float,
    sample_fps: float,
    width: int,
    height: int,
    timeout: float = ANALYSIS_TIMEOUT_SECONDS,
) -> np.ndarray:
    command = [
        ffmpeg,
        "-y",
        "-hide_banner",
        "-loglevel",
        "error",
        "-ss",
        f"{start:.6f}",
        "-i",
        str(input_path),
        "-t",
        f"{duration:.6f}",
        "-an",
        "-vf",
        f"fps={sample_fps:g},scale={width}:{height}:flags=area",
        "-f",
        "rawvideo",
        "-pix_fmt",
        "rgb24",
        "pipe:1",
    ]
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
        stdout, stderr = process.communicate(timeout=timeout)
    except subprocess.TimeoutExpired as error:
        _terminate(process)
        stdout, stderr = process.communicate()
        raise HTTPException(408, "Video frame extraction timed out") from error
    if process.returncode != 0:
        detail = stderr.decode("utf-8", errors="replace").strip()[-4000:]
        raise HTTPException(500, detail or f"FFmpeg failed (exit {process.returncode})")
    frame_bytes = width * height * 3
    count = len(stdout) // frame_bytes
    if count <= 0:
        raise HTTPException(422, "No video frames were decoded in the selected window")
    raw = stdout[: count * frame_bytes]
    return np.frombuffer(raw, dtype=np.uint8).reshape(count, height, width, 3)




def _extract_single_frame(
    ffmpeg: str,
    input_path: Path,
    root: Path,
    env: dict[str, str],
    *,
    time_value: float,
    width: int,
    height: int,
    timeout: float = ANALYSIS_TIMEOUT_SECONDS,
) -> np.ndarray:
    command = [
        ffmpeg,
        "-y",
        "-hide_banner",
        "-loglevel",
        "error",
        "-ss",
        f"{time_value:.6f}",
        "-i",
        str(input_path),
        "-frames:v",
        "1",
        "-an",
        "-vf",
        f"scale={width}:{height}:flags=area",
        "-f",
        "rawvideo",
        "-pix_fmt",
        "rgb24",
        "pipe:1",
    ]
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
        stdout, stderr = process.communicate(timeout=timeout)
    except subprocess.TimeoutExpired as error:
        _terminate(process)
        stdout, stderr = process.communicate()
        raise HTTPException(408, "Video frame extraction timed out") from error
    if process.returncode != 0:
        detail = stderr.decode("utf-8", errors="replace").strip()[-4000:]
        raise HTTPException(500, detail or f"FFmpeg failed (exit {process.returncode})")
    frame_bytes = width * height * 3
    if len(stdout) < frame_bytes:
        raise HTTPException(422, "No video frame was decoded at the selected time")
    raw = stdout[:frame_bytes]
    return np.frombuffer(raw, dtype=np.uint8).reshape(height, width, 3)


def _stderr_text(stream_file: Any) -> str:
    stream_file.flush()
    stream_file.seek(0)
    return stream_file.read().decode("utf-8", errors="replace").strip()[-4000:]


def _iter_extracted_frames(
    ffmpeg: str,
    input_path: Path,
    root: Path,
    env: dict[str, str],
    *,
    start: float,
    duration: float,
    sample_fps: float,
    width: int,
    height: int,
    timeout: float,
) -> Iterator[np.ndarray]:
    command = [
        ffmpeg,
        "-y",
        "-hide_banner",
        "-loglevel",
        "error",
        "-ss",
        f"{start:.6f}",
        "-i",
        str(input_path),
        "-t",
        f"{duration:.6f}",
        "-an",
        "-vf",
        f"fps={sample_fps:g},scale={width}:{height}:flags=area",
        "-f",
        "rawvideo",
        "-pix_fmt",
        "rgb24",
        "pipe:1",
    ]
    frame_bytes = width * height * 3
    stderr_file = (root / "ffmpeg-extract.log").open("w+b")
    process = subprocess.Popen(
        command,
        cwd=root,
        env=env,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=stderr_file,
        bufsize=0,
        start_new_session=os.name != "nt",
    )
    stream = process.stdout
    deadline = time.monotonic() + timeout
    pending = bytearray()
    frame_count = 0
    try:
        if stream is None:
            raise HTTPException(500, "FFmpeg frame stream is unavailable")
        while True:
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise HTTPException(408, "Video frame extraction timed out")
            if os.name != "nt":
                ready, _, _ = select.select([stream], [], [], min(remaining, 0.5))
                if not ready:
                    continue
            chunk = stream.read(frame_bytes - len(pending))
            if not chunk:
                break
            pending.extend(chunk)
            if len(pending) < frame_bytes:
                continue
            frame = np.frombuffer(bytes(pending), dtype=np.uint8).reshape(height, width, 3)
            pending.clear()
            frame_count += 1
            yield frame
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            raise HTTPException(408, "Video frame extraction timed out")
        try:
            returncode = process.wait(timeout=max(0.1, remaining))
        except subprocess.TimeoutExpired as error:
            raise HTTPException(408, "Video frame extraction timed out") from error
        if returncode != 0:
            detail = _stderr_text(stderr_file)
            raise HTTPException(500, detail or f"FFmpeg failed (exit {returncode})")
        if frame_count <= 0:
            raise HTTPException(422, "No video frames were decoded in the selected window")
    finally:
        if process.poll() is None:
            _terminate(process)
            try:
                process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                pass
        if stream is not None:
            stream.close()
        stderr_file.close()


def _dilate(mask: np.ndarray, radius: int = 1) -> np.ndarray:
    height, width = mask.shape
    padded = np.pad(mask, radius, mode="constant", constant_values=False)
    out = np.zeros_like(mask)
    for dy in range(-radius, radius + 1):
        for dx in range(-radius, radius + 1):
            out |= padded[radius + dy : radius + dy + height, radius + dx : radius + dx + width]
    return out


def _erode(mask: np.ndarray, radius: int = 1) -> np.ndarray:
    height, width = mask.shape
    padded = np.pad(mask, radius, mode="constant", constant_values=False)
    out = np.ones_like(mask)
    for dy in range(-radius, radius + 1):
        for dx in range(-radius, radius + 1):
            out &= padded[radius + dy : radius + dy + height, radius + dx : radius + dx + width]
    return out


def _clean_mask(mask: np.ndarray) -> np.ndarray:
    opened = _dilate(_erode(mask, 1), 1)
    return _erode(_dilate(opened, 1), 1)


def _fill_holes(mask: np.ndarray) -> np.ndarray:
    height, width = mask.shape
    outside = np.zeros_like(mask)
    stack: list[tuple[int, int]] = []

    def seed(y: int, x: int) -> None:
        if not mask[y, x] and not outside[y, x]:
            outside[y, x] = True
            stack.append((y, x))

    for x in range(width):
        seed(0, x)
        seed(height - 1, x)
    for y in range(height):
        seed(y, 0)
        seed(y, width - 1)
    while stack:
        y, x = stack.pop()
        if y > 0:
            seed(y - 1, x)
        if y + 1 < height:
            seed(y + 1, x)
        if x > 0:
            seed(y, x - 1)
        if x + 1 < width:
            seed(y, x + 1)
    return mask | (~mask & ~outside)


def _components(mask: np.ndarray) -> list[list[tuple[int, int]]]:
    height, width = mask.shape
    visited = np.zeros((height, width), dtype=bool)
    rows, cols = np.nonzero(mask)
    components: list[list[tuple[int, int]]] = []
    for start_y, start_x in zip(rows.tolist(), cols.tolist(), strict=False):
        if visited[start_y, start_x]:
            continue
        visited[start_y, start_x] = True
        stack = [(start_y, start_x)]
        pixels: list[tuple[int, int]] = []
        while stack:
            y, x = stack.pop()
            pixels.append((y, x))
            for ny in range(max(0, y - 1), min(height, y + 2)):
                for nx in range(max(0, x - 1), min(width, x + 2)):
                    if mask[ny, nx] and not visited[ny, nx]:
                        visited[ny, nx] = True
                        stack.append((ny, nx))
        components.append(pixels)
    return components


def _signed_area(points: list[tuple[float, float]]) -> float:
    total = 0.0
    count = len(points)
    for index in range(count):
        x0, y0 = points[index]
        x1, y1 = points[(index + 1) % count]
        total += x0 * y1 - x1 * y0
    return total / 2.0


def _trace_rings(pixels: set[tuple[int, int]]) -> list[list[tuple[float, float]]]:
    edges: dict[tuple[int, int], list[tuple[int, int]]] = {}

    def add(start: tuple[int, int], end: tuple[int, int]) -> None:
        edges.setdefault(start, []).append(end)

    for y, x in pixels:
        if (y - 1, x) not in pixels:
            add((x, y), (x + 1, y))
        if (y, x + 1) not in pixels:
            add((x + 1, y), (x + 1, y + 1))
        if (y + 1, x) not in pixels:
            add((x + 1, y + 1), (x, y + 1))
        if (y, x - 1) not in pixels:
            add((x, y + 1), (x, y))

    used: set[tuple[tuple[int, int], tuple[int, int]]] = set()
    rings: list[list[tuple[float, float]]] = []
    for start, ends in edges.items():
        for end in ends:
            if (start, end) in used:
                continue
            used.add((start, end))
            ring: list[tuple[int, int]] = [start]
            current = end
            limit = max(16, len(pixels) * 4)
            while current != start and len(ring) < limit:
                ring.append(current)
                options = [item for item in edges.get(current, []) if (current, item) not in used]
                if not options:
                    break
                nxt = options[0]
                used.add((current, nxt))
                current = nxt
            if current == start and len(ring) >= 3:
                rings.append([(float(px), float(py)) for px, py in ring])
    return rings


def _rdp_open(points: list[tuple[float, float]], epsilon: float) -> list[tuple[float, float]]:
    if len(points) <= 2:
        return points
    keep = [False] * len(points)
    keep[0] = keep[-1] = True
    stack = [(0, len(points) - 1)]
    while stack:
        start, end = stack.pop()
        if end <= start + 1:
            continue
        ax, ay = points[start]
        bx, by = points[end]
        dx, dy = bx - ax, by - ay
        length_sq = dx * dx + dy * dy
        max_dist = -1.0
        max_index = -1
        for index in range(start + 1, end):
            px, py = points[index]
            if length_sq == 0:
                dist = (px - ax) ** 2 + (py - ay) ** 2
            else:
                dist = ((px - ax) * dy - (py - ay) * dx) ** 2 / length_sq
            if dist > max_dist:
                max_dist = dist
                max_index = index
        if max_dist > epsilon * epsilon and max_index >= 0:
            keep[max_index] = True
            stack.append((start, max_index))
            stack.append((max_index, end))
    return [point for point, kept in zip(points, keep, strict=False) if kept]


def _simplify_ring(points: list[tuple[float, float]], epsilon: float) -> list[tuple[float, float]]:
    if epsilon <= 0 or len(points) <= 4:
        return points
    first_x, first_y = points[0]
    far_index = max(
        range(1, len(points)),
        key=lambda index: (points[index][0] - first_x) ** 2 + (points[index][1] - first_y) ** 2,
    )
    chain_a = _rdp_open(points[: far_index + 1], epsilon)
    chain_b = _rdp_open(points[far_index:] + [points[0]], epsilon)
    simplified = chain_a[:-1] + chain_b[:-1]
    return simplified if len(simplified) >= 3 else points


def _edge_mask(frame: np.ndarray, sensitivity: float) -> np.ndarray:
    gray = (
        frame[..., 0].astype(np.float32) * 0.299
        + frame[..., 1].astype(np.float32) * 0.587
        + frame[..., 2].astype(np.float32) * 0.114
    )
    gx = np.zeros_like(gray)
    gy = np.zeros_like(gray)
    gx[:, 1:-1] = gray[:, 2:] - gray[:, :-2]
    gy[1:-1, :] = gray[2:, :] - gray[:-2, :]
    magnitude = np.abs(gx) + np.abs(gy)
    return magnitude > max(8.0, sensitivity * 1.2)


def _subject_mask(
    frame: np.ndarray,
    sensitivity: float,
    *,
    focus_x: float = 0.5,
    focus_y: float = 0.52,
    focus_width: float = 0.4,
    focus_height: float = 0.9,
    subject_threshold: float = 0.8,
    center_bias: float = 5.0,
) -> np.ndarray:
    height, width = frame.shape[:2]
    step = max(1, int(math.ceil(max(height, width) / 240.0)))
    small = frame[::step, ::step].astype(np.float32)
    small_height, small_width = small.shape[:2]
    if small_height < 8 or small_width < 8:
        return np.zeros((height, width), dtype=bool)
    quantized = (small // 32).astype(np.int16)
    indices = quantized[..., 0] * 64 + quantized[..., 1] * 8 + quantized[..., 2]
    yy, xx = np.mgrid[0:small_height, 0:small_width]
    cx = small_width * focus_x
    cy = small_height * focus_y
    radius_x = max(1.0, small_width * focus_width * 0.5)
    radius_y = max(1.0, small_height * focus_height * 0.5)
    foreground = ((xx - cx) / radius_x) ** 2 + ((yy - cy) / radius_y) ** 2 < 1.0
    background_radius_x = min(0.98, max(0.45, focus_width * 0.5 + 0.25))
    background_radius_y = min(0.98, max(0.62, focus_height * 0.5 + 0.17))
    background = ~(
        ((xx - cx) / max(1.0, small_width * background_radius_x)) ** 2
        + ((yy - cy) / max(1.0, small_height * background_radius_y)) ** 2
        < 1.0
    )
    center_penalty = (
        ((xx - cx) / max(1.0, small_width * 0.5)) ** 2
        + ((yy - cy) / max(1.0, small_height * 0.5)) ** 2
    ) / 2.0
    threshold = min(2.5, max(0.1, subject_threshold))
    mask = np.zeros((small_height, small_width), dtype=bool)
    for _ in range(4):
        fg_hist = np.bincount(indices[foreground], minlength=512).astype(np.float32) + 1.0
        bg_hist = np.bincount(indices[background], minlength=512).astype(np.float32) + 1.0
        ratio = np.log((fg_hist / fg_hist.sum()) / (bg_hist / bg_hist.sum()))
        score = ratio[indices] - center_bias * (center_penalty ** 2)
        mask = score > threshold
        mask = _clean_mask(_erode(_fill_holes(_dilate(mask, 1)), 1))
        kept = np.zeros_like(mask)
        components = _components(mask)
        minimum_component = max(24, int(small_height * small_width * 0.002))
        for component in components:
            if len(component) < minimum_component:
                continue
            ys = [pixel[0] for pixel in component]
            xs = [pixel[1] for pixel in component]
            center_x = sum(xs) / len(xs) / small_width
            center_y = sum(ys) / len(ys) / small_height
            if 0.15 < center_x < 0.85 and 0.05 < center_y < 0.95:
                kept[np.array(ys), np.array(xs)] = True
        mask = kept
        if not mask.any():
            break
        foreground = mask
        background = ~_dilate(mask, 3)
        if background.sum() < 32:
            background = ~mask
    if not mask.any():
        return np.zeros((height, width), dtype=bool)
    rows = np.minimum(np.arange(height) * small_height // height, small_height - 1)
    cols = np.minimum(np.arange(width) * small_width // width, small_width - 1)
    return mask[rows[:, None], cols[None, :]]


def _mask_detections(
    mask: np.ndarray, *, simplification: float, min_area: float
) -> list[dict[str, Any]]:
    components = [pixels for pixels in _components(mask) if len(pixels) >= min_area]
    components.sort(key=len, reverse=True)
    components = components[:MAX_COMPONENTS_PER_FRAME]
    detections: list[dict[str, Any]] = []
    for pixels in components:
        pixel_set = set(pixels)
        ys = [item[0] for item in pixels]
        xs = [item[1] for item in pixels]
        bbox = (min(xs), min(ys), max(xs) + 1, max(ys) + 1)
        centroid = (
            sum(xs) / len(xs) + 0.5,
            sum(ys) / len(ys) + 0.5,
        )
        rings = _trace_rings(pixel_set)
        if simplification > 0:
            rings = [_simplify_ring(ring, simplification) for ring in rings]
        rings = [ring for ring in rings if len(ring) >= 3 and abs(_signed_area(ring)) >= 1.0]
        if not rings:
            continue
        rings.sort(key=lambda ring: abs(_signed_area(ring)), reverse=True)
        detections.append({"bbox": bbox, "centroid": centroid, "area": len(pixels), "rings": rings})
    return detections


def _detections(
    frame: np.ndarray,
    background: np.ndarray | None,
    *,
    sensitivity: float,
    simplification: float,
    min_area: float,
    mode: str,
    focus_x: float = 0.5,
    focus_y: float = 0.52,
    focus_width: float = 0.4,
    focus_height: float = 0.9,
    subject_threshold: float = 0.8,
    center_bias: float = 5.0,
) -> list[dict[str, Any]]:
    if mode == "motion":
        subject = _subject_mask(
            frame,
            sensitivity,
            focus_x=focus_x,
            focus_y=focus_y,
            focus_width=focus_width,
            focus_height=focus_height,
            subject_threshold=subject_threshold,
            center_bias=center_bias,
        )
        if subject.any():
            mask = subject
        elif background is not None:
            diff = np.abs(frame.astype(np.int16) - background.astype(np.int16)).max(axis=2)
            mask = _clean_mask(diff > sensitivity)
        else:
            mask = _erode(_dilate(_edge_mask(frame, sensitivity), 1), 1)
            mask = _clean_mask(_fill_holes(mask))
    else:
        mask = _erode(_dilate(_edge_mask(frame, sensitivity), 1), 1)
        mask = _clean_mask(_fill_holes(mask))
    return _mask_detections(mask, simplification=simplification, min_area=min_area)


def _iou(a: tuple[int, int, int, int], b: tuple[int, int, int, int]) -> float:
    ax0, ay0, ax1, ay1 = a
    bx0, by0, bx1, by1 = b
    left = max(ax0, bx0)
    top = max(ay0, by0)
    right = min(ax1, bx1)
    bottom = min(ay1, by1)
    if right <= left or bottom <= top:
        return 0.0
    intersection = (right - left) * (bottom - top)
    area_a = (ax1 - ax0) * (ay1 - ay0)
    area_b = (bx1 - bx0) * (by1 - by0)
    union = area_a + area_b - intersection
    return intersection / union if union > 0 else 0.0


def _same_shape(
    first: list[list[tuple[float, float]]], second: list[list[tuple[float, float]]]
) -> bool:
    if len(first) != len(second):
        return False
    return all(len(a) == len(b) for a, b in zip(first, second, strict=False))


def _smooth_rings(
    previous: list[list[tuple[float, float]]],
    current: list[list[tuple[float, float]]],
    amount: float = 0.4,
) -> list[list[tuple[float, float]]]:
    if not _same_shape(previous, current):
        return current
    result: list[list[tuple[float, float]]] = []
    for prev_ring, cur_ring in zip(previous, current, strict=False):
        blended = [
            (
                prev_x + (cur_x - prev_x) * amount,
                prev_y + (cur_y - prev_y) * amount,
            )
            for (prev_x, prev_y), (cur_x, cur_y) in zip(prev_ring, cur_ring, strict=False)
        ]
        result.append(blended)
    return result


def _round_rings(rings: list[list[tuple[float, float]]]) -> list[list[list[float]]]:
    return [[[round(float(x), 2), round(float(y), 2)] for x, y in ring] for ring in rings]


def _track_frames(
    frames: Iterable[np.ndarray],
    *,
    width: int,
    height: int,
    background: np.ndarray | None,
    sensitivity: float = 28.0,
    simplification: float = 1.5,
    min_area: float = 80.0,
    mode: str = "motion",
    stabilize: bool = True,
    focus_x: float = 0.5,
    focus_y: float = 0.52,
    focus_width: float = 0.4,
    focus_height: float = 0.9,
    subject_threshold: float = 0.8,
    center_bias: float = 5.0,
) -> list[dict[str, Any]]:
    max_gap = 2
    next_id = 1
    tracks: list[dict[str, Any]] = []
    frame_count = 0
    diagonal = math.hypot(width, height)
    distance_limit = max(18.0, diagonal * 0.08)
    for frame_index, frame in enumerate(frames):
        frame_count = frame_index + 1
        detections = _detections(
            frame,
            background,
            sensitivity=sensitivity,
            simplification=simplification,
            min_area=min_area,
            mode=mode,
            focus_x=focus_x,
            focus_y=focus_y,
            focus_width=focus_width,
            focus_height=focus_height,
            subject_threshold=subject_threshold,
            center_bias=center_bias,
        )
        candidates: list[tuple[float, int, int]] = []
        for track_index, track in enumerate(tracks):
            if frame_index - track["lastFrame"] > max_gap + 1:
                continue
            for detection_index, detection in enumerate(detections):
                overlap = _iou(track["bbox"], detection["bbox"])
                distance = math.hypot(
                    detection["centroid"][0] - track["centroid"][0],
                    detection["centroid"][1] - track["centroid"][1],
                )
                if overlap <= 0.02 and distance > distance_limit:
                    continue
                score = overlap * 2.0 + max(0.0, 1.0 - distance / distance_limit)
                candidates.append((score, track_index, detection_index))
        candidates.sort(key=lambda item: item[0], reverse=True)
        matched_tracks: set[int] = set()
        matched_detections: set[int] = set()
        for _score, track_index, detection_index in candidates:
            if track_index in matched_tracks or detection_index in matched_detections:
                continue
            matched_tracks.add(track_index)
            matched_detections.add(detection_index)
            track = tracks[track_index]
            detection = detections[detection_index]
            rings = detection["rings"]
            if stabilize and track["rings"] is not None:
                rings = _smooth_rings(track["rings"], rings)
            track["rings"] = rings
            track["bbox"] = detection["bbox"]
            track["centroid"] = detection["centroid"]
            track["lastFrame"] = frame_index
            track["frames"].append({"frame": frame_index, "polygons": _round_rings(rings)})
        for detection_index, detection in enumerate(detections):
            if detection_index in matched_detections:
                continue
            track = {
                "id": next_id,
                "bbox": detection["bbox"],
                "centroid": detection["centroid"],
                "lastFrame": frame_index,
                "rings": detection["rings"],
                "frames": [
                    {"frame": frame_index, "polygons": _round_rings(detection["rings"])}
                ],
            }
            next_id += 1
            tracks.append(track)
    minimum_frames = 1 if frame_count <= 2 else 2
    kept = [track for track in tracks if len(track["frames"]) >= minimum_frames]
    kept.sort(key=lambda track: (track["frames"][0]["frame"], track["id"]))
    if len(kept) > MAX_TRACKS:
        ranked = sorted(kept, key=lambda track: len(track["frames"]), reverse=True)[:MAX_TRACKS]
        kept = sorted(ranked, key=lambda track: (track["frames"][0]["frame"], track["id"]))
    result: list[dict[str, Any]] = []
    for index, track in enumerate(kept):
        result.append(
            {
                "id": index + 1,
                "colorIndex": index % PALETTE_SIZE,
                "firstFrame": track["frames"][0]["frame"],
                "lastFrame": track["frames"][-1]["frame"],
                "frames": track["frames"],
            }
        )
    return result


def analyze_frames(
    frames: np.ndarray,
    *,
    sensitivity: float = 28.0,
    simplification: float = 1.5,
    min_area: float = 80.0,
    mode: str = "motion",
    stabilize: bool = True,
    focus_x: float = 0.5,
    focus_y: float = 0.52,
    focus_width: float = 0.4,
    focus_height: float = 0.9,
    subject_threshold: float = 0.8,
    center_bias: float = 5.0,
) -> list[dict[str, Any]]:
    data = np.asarray(frames, dtype=np.uint8)
    if data.ndim != 4 or data.shape[0] == 0:
        return []
    frame_count = data.shape[0]
    sample_step = max(1, frame_count // 24)
    sample = data[::sample_step][:24]
    background = np.median(sample, axis=0).astype(np.uint8) if frame_count >= 2 else None
    return _track_frames(
        iter(data),
        width=int(data.shape[2]),
        height=int(data.shape[1]),
        background=background,
        sensitivity=sensitivity,
        simplification=simplification,
        min_area=min_area,
        mode=mode,
        stabilize=stabilize,
        focus_x=focus_x,
        focus_y=focus_y,
        focus_width=focus_width,
        focus_height=focus_height,
        subject_threshold=subject_threshold,
        center_bias=center_bias,
    )


@router.post("/rotoscope/detect")
def detect_frame(request: RotoscopeDetectRequest) -> dict[str, Any]:
    ffmpeg = shutil.which("ffmpeg")
    ffprobe = shutil.which("ffprobe")
    if not ffmpeg or not ffprobe:
        raise HTTPException(503, "FFmpeg is not installed on this host.")

    raw = _decode_input(request.input)
    root = Path(tempfile.mkdtemp(prefix="indigoq-rotoscope-detect-"))
    try:
        input_path = root / "input"
        input_path.write_bytes(raw)
        env = _environment(root)
        width, height, duration = _probe_video(ffprobe, input_path, root, env)
        time_value = min(max(0.0, request.time), max(0.0, duration - 0.001))
        scale = min(1.0, request.maxEdge / max(width, height))
        out_width = max(2, int(round(width * scale)))
        out_height = max(2, int(round(height * scale)))
        frame = _extract_single_frame(
            ffmpeg,
            input_path,
            root,
            env,
            time_value=time_value,
            width=out_width,
            height=out_height,
        )
        detections = _detections(
            frame,
            None,
            sensitivity=request.sensitivity,
            simplification=request.simplification,
            min_area=request.minArea,
            mode=request.mode,
            focus_x=request.focusX,
            focus_y=request.focusY,
            focus_width=request.focusWidth,
            focus_height=request.focusHeight,
            subject_threshold=request.subjectThreshold,
            center_bias=request.centerBias,
        )
        tracks: list[dict[str, Any]] = []
        for index, detection in enumerate(detections[:MAX_TRACKS]):
            tracks.append(
                {
                    "id": index + 1,
                    "colorIndex": index % PALETTE_SIZE,
                    "firstFrame": 0,
                    "lastFrame": 0,
                    "frames": [
                        {"frame": 0, "polygons": _round_rings(detection["rings"])}
                    ],
                }
            )
        return {
            "width": out_width,
            "height": out_height,
            "sourceWidth": width,
            "sourceHeight": height,
            "sampleFps": 12,
            "frameCount": 1,
            "duration": 0,
            "clipStart": time_value,
            "clipEnd": time_value,
            "tracks": tracks,
        }
    finally:
        shutil.rmtree(root, ignore_errors=True)


@router.post("/rotoscope/analyze")
def analyze_video(request: RotoscopeRequest) -> dict[str, Any]:
    ffmpeg = shutil.which("ffmpeg")
    ffprobe = shutil.which("ffprobe")
    if not ffmpeg or not ffprobe:
        raise HTTPException(503, "FFmpeg is not installed on this host.")

    raw = _decode_input(request.input)
    root = Path(tempfile.mkdtemp(prefix="indigoq-rotoscope-"))
    try:
        input_path = root / "input"
        input_path.write_bytes(raw)
        env = _environment(root)
        width, height, duration = _probe_video(ffprobe, input_path, root, env)
        end = min(duration, request.end if request.end is not None else duration)
        if request.start >= end:
            raise HTTPException(422, "Clip window start must be before its end")
        clip_duration = end - request.start
        timeout = max(ANALYSIS_TIMEOUT_SECONDS, clip_duration * EXTRACTION_TIMEOUT_PER_SECOND)
        scale = min(1.0, request.maxEdge / max(width, height))
        out_width = max(2, int(round(width * scale)))
        out_height = max(2, int(round(height * scale)))
        background: np.ndarray | None = None
        if request.mode == "motion":
            background_fps = min(request.sampleFps, 24.0 / clip_duration)
            sample_frames = _extract_frames(
                ffmpeg,
                input_path,
                root,
                env,
                start=request.start,
                duration=clip_duration,
                sample_fps=max(background_fps, 1e-6),
                width=out_width,
                height=out_height,
                timeout=timeout,
            )
            if sample_frames.shape[0] >= 1:
                background = np.median(sample_frames[:24], axis=0).astype(np.uint8)
        frame_count = 0
        frames_iter = _iter_extracted_frames(
            ffmpeg,
            input_path,
            root,
            env,
            start=request.start,
            duration=clip_duration,
            sample_fps=request.sampleFps,
            width=out_width,
            height=out_height,
            timeout=timeout,
        )

        def counted_frames() -> Iterator[np.ndarray]:
            nonlocal frame_count
            for frame in frames_iter:
                frame_count += 1
                yield frame

        tracks = _track_frames(
            counted_frames(),
            width=out_width,
            height=out_height,
            background=background,
            sensitivity=request.sensitivity,
            simplification=request.simplification,
            min_area=request.minArea,
            mode=request.mode,
            stabilize=request.stabilize,
            focus_x=request.focusX,
            focus_y=request.focusY,
            focus_width=request.focusWidth,
            focus_height=request.focusHeight,
            subject_threshold=request.subjectThreshold,
            center_bias=request.centerBias,
        )
        if frame_count <= 0:
            raise HTTPException(422, "No video frames were decoded in the selected window")
        return {
            "width": out_width,
            "height": out_height,
            "sourceWidth": width,
            "sourceHeight": height,
            "sampleFps": request.sampleFps,
            "frameCount": frame_count,
            "duration": frame_count / request.sampleFps,
            "clipStart": request.start,
            "clipEnd": request.start + clip_duration,
            "tracks": tracks,
        }
    finally:
        shutil.rmtree(root, ignore_errors=True)
