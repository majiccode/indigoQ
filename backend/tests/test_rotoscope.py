"""Tests for rotoscope frame analysis."""

from __future__ import annotations

import base64
import io
import shutil
from pathlib import Path

import numpy as np
import pytest
from fastapi.testclient import TestClient
from PIL import Image

from app.main import create_app
from app.rotoscope import _detections, _simplify_ring, analyze_frames


def _moving_square_frames(count: int = 8) -> np.ndarray:
    frames = np.zeros((count, 60, 80, 3), dtype=np.uint8)
    for index in range(count):
        left = 4 + index * 8
        frames[index, 22:34, left : left + 12] = 255
    return frames


def test_analyze_frames_tracks_moving_square() -> None:
    tracks = analyze_frames(
        _moving_square_frames(),
        sensitivity=30,
        simplification=0.5,
        min_area=20,
        mode="motion",
        stabilize=False,
    )
    assert len(tracks) == 1
    track = tracks[0]
    assert track["id"] == 1
    assert len(track["frames"]) >= 6
    assert track["firstFrame"] == 0
    first_polygons = track["frames"][0]["polygons"]
    assert len(first_polygons) >= 1
    ring = first_polygons[0]
    assert len(ring) >= 3
    xs = [point[0] for point in ring]
    ys = [point[1] for point in ring]
    assert min(xs) >= 3
    assert max(xs) <= 17
    assert min(ys) >= 21
    assert max(ys) <= 35


def test_analyze_frames_edge_mode_finds_static_shape() -> None:
    frames = np.zeros((1, 60, 80, 3), dtype=np.uint8)
    frames[0, 10:40, 15:55] = 255
    tracks = analyze_frames(
        frames,
        sensitivity=20,
        simplification=0,
        min_area=20,
        mode="edges",
        stabilize=False,
    )
    assert len(tracks) == 1
    assert tracks[0]["frames"][0]["polygons"]


def test_detect_motion_mode_segments_central_subject_without_background() -> None:
    frame = np.zeros((60, 80, 3), dtype=np.uint8)
    frame[8:52, 24:56] = (180, 120, 90)
    detections = _detections(
        frame,
        None,
        sensitivity=28,
        simplification=0,
        min_area=20,
        mode="motion",
    )
    assert len(detections) == 1
    assert detections[0]["bbox"] == (24, 8, 56, 52)


def test_subject_focus_controls_select_region() -> None:
    frame = np.zeros((60, 80, 3), dtype=np.uint8)
    frame[18:42, 6:26] = (210, 90, 70)
    frame[18:42, 54:74] = (60, 110, 210)
    left = _detections(
        frame,
        None,
        sensitivity=28,
        simplification=0,
        min_area=20,
        mode="motion",
        focus_x=0.2,
    )
    right = _detections(
        frame,
        None,
        sensitivity=28,
        simplification=0,
        min_area=20,
        mode="motion",
        focus_x=0.8,
    )
    assert left and left[0]["bbox"][0] < 40
    assert right and right[0]["bbox"][0] >= 40


def test_simplify_ring_collapses_redundant_points() -> None:
    angles = np.linspace(0, 2 * np.pi, 40, endpoint=False)
    ring = [(50 + 20 * np.cos(angle), 50 + 20 * np.sin(angle)) for angle in angles]
    simplified = _simplify_ring(ring, 1.5)
    assert 4 <= len(simplified) < len(ring)


def test_rotoscope_endpoint_missing_ffmpeg(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    import app.rotoscope as rotoscope_module

    monkeypatch.setattr(rotoscope_module.shutil, "which", lambda name: None)
    client = TestClient(create_app(tmp_path / "graph.json"))
    response = client.post(
        "/api/studio/rotoscope/analyze",
        json={"input": "data:video/mp4;base64,AAAA"},
    )
    assert response.status_code == 503
    assert "ffmpeg" in response.json()["detail"].lower()


def test_rotoscope_endpoint_rejects_invalid_input(tmp_path: Path) -> None:
    if not shutil.which("ffmpeg") or not shutil.which("ffprobe"):
        pytest.skip("FFmpeg is not installed")
    client = TestClient(create_app(tmp_path / "graph.json"))
    response = client.post(
        "/api/studio/rotoscope/analyze",
        json={"input": "not-a-data-url"},
    )
    assert response.status_code == 422


def test_rotoscope_endpoint_analyzes_video(tmp_path: Path) -> None:
    if not shutil.which("ffmpeg") or not shutil.which("ffprobe"):
        pytest.skip("FFmpeg is not installed")
    frames = _moving_square_frames(12)
    images = [Image.fromarray(frame) for frame in frames]
    buffer = io.BytesIO()
    images[0].save(
        buffer, format="GIF", save_all=True, append_images=images[1:], duration=100, loop=0
    )
    data_url = "data:image/gif;base64," + base64.b64encode(buffer.getvalue()).decode("ascii")
    client = TestClient(create_app(tmp_path / "graph.json"))
    response = client.post(
        "/api/studio/rotoscope/analyze",
        json={
            "input": data_url,
            "start": 0,
            "end": 1.0,
            "sampleFps": 10,
            "maxEdge": 120,
            "minArea": 12,
        },
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["frameCount"] > 0
    assert body["width"] == 80
    assert body["height"] == 60
    assert len(body["tracks"]) >= 1
    assert body["tracks"][0]["frames"][0]["polygons"]


def test_rotoscope_endpoint_allows_long_clips(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import app.rotoscope as rotoscope_module

    frames = _moving_square_frames(4)
    monkeypatch.setattr(rotoscope_module.shutil, "which", lambda name: name)
    monkeypatch.setattr(rotoscope_module, "_probe_video", lambda *args, **kwargs: (80, 60, 3600.0))
    monkeypatch.setattr(rotoscope_module, "_extract_frames", lambda *args, **kwargs: frames[:2])
    monkeypatch.setattr(
        rotoscope_module, "_iter_extracted_frames", lambda *args, **kwargs: iter(frames)
    )
    client = TestClient(create_app(tmp_path / "graph.json"))
    response = client.post(
        "/api/studio/rotoscope/analyze",
        json={
            "input": "data:video/mp4;base64,AAAA",
            "start": 0,
            "end": 3600,
            "sampleFps": 12,
            "maxEdge": 120,
            "minArea": 12,
        },
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["frameCount"] == 4
    assert body["clipEnd"] == 3600


def test_rotoscope_detect_endpoint_reports_single_frame(tmp_path: Path) -> None:
    if not shutil.which("ffmpeg") or not shutil.which("ffprobe"):
        pytest.skip("FFmpeg is not installed")
    frames = _moving_square_frames(3)
    images = [Image.fromarray(frame) for frame in frames]
    buffer = io.BytesIO()
    images[0].save(
        buffer, format="GIF", save_all=True, append_images=images[1:], duration=100, loop=0
    )
    data_url = "data:image/gif;base64," + base64.b64encode(buffer.getvalue()).decode("ascii")
    client = TestClient(create_app(tmp_path / "graph.json"))
    response = client.post(
        "/api/studio/rotoscope/detect",
        json={
            "input": data_url,
            "time": 0.1,
            "maxEdge": 120,
            "minArea": 12,
            "mode": "edges",
        },
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["frameCount"] == 1
    assert body["clipStart"] == pytest.approx(0.1, abs=0.01)
    assert len(body["tracks"]) >= 1
    assert body["tracks"][0]["frames"][0]["polygons"]
