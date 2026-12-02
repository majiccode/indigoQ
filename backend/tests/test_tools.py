from __future__ import annotations

import json
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient

from app import ollama
from app.main import create_app


@pytest.fixture()
def client(tmp_path: Path) -> TestClient:
    return TestClient(create_app(tmp_path / "graph.json"))


@pytest.mark.parametrize(
    ("kind", "state"),
    [
        (
            "math-lab",
            {
                "expressions": "a=2\ny=a*x",
                "bounds": [-10, 10, -5, 5],
                "fitKind": "quadratic",
                "linear": {
                    "text": "A = [[1, 0], [0, 1]]\nv = [2, 1]",
                    "visible": True,
                    "selected": "v",
                },
                "field": {
                    "mode": "complex",
                    "fx": "-y",
                    "fy": "x",
                    "complex": "z^2",
                    "density": 16,
                },
                "complex": {"expression": "z^2 + 1", "z": [1, 1]},
            },
        ),
        ("data-table", {"columns": ["x", "y"], "rows": [["1", "2"]]}),
        ("ollama", {"model": "local", "prompt": "hello", "system": "", "temperature": 0.7}),
        (
            "chart-studio",
            {
                "settings": {"chart": "scatter", "x": "week", "y": "sales"},
                "table": {
                    "kind": "data-table", "columns": ["week", "sales"], "rows": [["1", "12"]]
                },
                "output": "week,sales\n1,12",
            },
        ),
        ("speech-to-text", {"settings": {"language": "en-US"}, "output": "Hello world"}),
        ("python-sandbox", {"settings": {"sourceId": "", "results": "[]"}, "output": "Hello"}),
    ],
)
def test_tool_persistence_and_type_matching(client: TestClient, kind: str, state: dict) -> None:
    client.put(
        "/api/graph",
        json={
            "workspaces": [
                {"id": "tool", "name": "Tool", "x": 0, "y": 0, "width": 600, "height": 500}
            ],
            "wires": [],
        },
    )
    assert client.post("/api/workspaces/tool/type", json={"type": kind}).status_code == 200
    response = client.put("/api/workspaces/tool/tool", json={"kind": kind, **state})
    assert response.status_code == 200, response.text
    saved = response.json()["workspaces"][0]["tool"]
    assert saved["kind"] == kind
    assert client.get("/api/graph").json()["workspaces"][0]["tool"] == saved
    if kind != "data-table":
        response = client.put(
            "/api/workspaces/tool/tool", json={"kind": "data-table", "columns": [], "rows": []}
        )
        assert response.status_code == 409


def mock_ollama(monkeypatch, handler):
    real_client = httpx.AsyncClient
    monkeypatch.setattr(
        ollama.httpx,
        "AsyncClient",
        lambda **kwargs: real_client(transport=httpx.MockTransport(handler), **kwargs),
    )


def test_auto_update_persistence(client: TestClient) -> None:
    client.put(
        "/api/graph",
        json={"workspaces": [{"id": "processor", "name": "SQL", "type": "sql",
                              "x": 0, "y": 0, "width": 400, "height": 300}], "wires": []},
    )
    for enabled in [True, False]:
        response = client.put("/api/workspaces/processor/auto-update", json={"enabled": enabled})
        assert response.status_code == 200
        assert client.get("/api/graph").json()["workspaces"][0]["autoUpdate"] is enabled


def test_ollama_models_and_stream(client: TestClient, monkeypatch) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/api/tags":
            return httpx.Response(200, json={"models": [{"name": "local:test"}]})
        body = json.loads(request.content)
        assert body["format"] == "json"
        assert body["options"]["temperature"] == 0.3
        assert body["stream"] is True
        assert body["think"] is False
        assert body["keep_alive"] == "10m"
        return httpx.Response(
            200,
            text='{"response":"hello","done":false}\n{"response":"!","done":true}\n',
        )

    mock_ollama(monkeypatch, handler)
    assert client.get("/api/ollama/models").json()["models"][0]["name"] == "local:test"
    response = client.post(
        "/api/ollama/generate",
        json={
            "model": "local:test", "prompt": "hello", "temperature": 0.3,
            "jsonOutput": True, "think": False,
        },
    )
    assert response.status_code == 200
    events = [json.loads(line) for line in response.text.splitlines()]
    assert "".join(event["response"] for event in events) == "hello!"
    assert events[-1]["done"]


def test_ollama_unavailable(client: TestClient, monkeypatch) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("offline", request=request)

    mock_ollama(monkeypatch, handler)
    assert client.get("/api/ollama/models").status_code == 502
    response = client.post("/api/ollama/generate", json={"model": "missing", "prompt": "hello"})
    assert response.status_code == 502


def test_tool_invalid_bounds_and_ragged_rows(client: TestClient) -> None:
    response = client.put(
        "/api/workspaces/missing/tool",
        json={"kind": "math-lab", "expressions": "y=x", "bounds": [1, -1, -5, 5]},
    )
    assert response.status_code == 422
    response = client.put(
        "/api/workspaces/missing/tool",
        json={"kind": "data-table", "columns": ["x"], "rows": [["1", "2"]]},
    )
    assert response.status_code == 422


def test_python_sandbox_sections_text_tables_and_images(client: TestClient) -> None:
    code = """# %% Imports
import math

print("pi", round(math.pi, 3))
for doc in texts:
    print("doc", doc["name"], doc["text"])

# %% Table
result = {"columns": ["x", "y"], "rows": [[1, 2], [3, 4]]}

# %% Plot
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt

fig, ax = plt.subplots()
ax.plot([0, 1, 2], [0, 1, 4])
"""
    response = client.post(
        "/api/studio/python",
        json={
            "code": code,
            "timeout": 15,
            "inputs": {"texts": [{"name": "Notes", "text": "hello"}]},
        },
    )
    assert response.status_code == 200, response.text
    payload = response.json()
    assert [section["title"] for section in payload["sections"]] == [
        "Imports",
        "Table",
        "Plot",
    ]
    assert "pi 3.142" in payload["sections"][0]["stdout"]
    assert "doc Notes hello" in payload["sections"][0]["stdout"]
    assert payload["table"] == {"columns": ["x", "y"], "rows": [["1", "2"], ["3", "4"]]}
    assert payload["sections"][2]["images"]
    assert payload["sections"][2]["images"][0]["dataUrl"].startswith("data:image/png;base64,")


def test_python_sandbox_blocks_dangerous_operations(client: TestClient) -> None:
    response = client.post(
        "/api/studio/python",
        json={
            "code": "import subprocess\nsubprocess.run(['echo', 'nope'])\n",
            "timeout": 5,
        },
    )
    assert response.status_code == 200, response.text
    section = response.json()["sections"][0]
    assert section["error"] is True
    assert "disabled in the Python sandbox" in section["stderr"]
