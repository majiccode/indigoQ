import base64
import io
import json
from pathlib import Path

from fastapi.testclient import TestClient
from PIL import Image

from app.main import create_app
from app.models import Graph

EXAMPLES = Path(__file__).resolve().parents[2] / "frontend" / "public" / "examples"


def test_slideshow_python_sphere_regenerates_a_real_figure(tmp_path: Path) -> None:
    graph = json.loads((EXAMPLES / "slide-show.json").read_text())["graph"]
    sandbox = next(w for w in graph["workspaces"] if w["id"] == "slides-sandbox")
    client = TestClient(create_app(tmp_path / "graph.json"))
    response = client.post(
        "/api/studio/python",
        json={
            "code": sandbox["tool"]["text"],
            "timeout": 15,
            "inputs": {"texts": [], "tables": [], "files": [], "controls": {}},
        },
    )
    assert response.status_code == 200, response.text
    result = response.json()
    assert not result["error"], result["stderr"]
    figures = [image for section in result["sections"] for image in section["images"]]
    assert figures
    image = Image.open(io.BytesIO(base64.b64decode(figures[0]["dataUrl"].split(",", 1)[1])))
    assert image.width >= 600 and image.height >= 600


def test_signal_loom_and_time_machine_roundtrip(tmp_path: Path) -> None:
    client = TestClient(create_app(tmp_path / "graph.json"))
    frame = {
        "time": 0, "text": "sensor",
        "table": {"kind": "data-table", "columns": ["heartRate"], "rows": [["90"]]},
        "controls": {"frequency": 400},
    }
    recording = json.dumps({
        "version": 1, "sourceName": "Sensor", "frames": [frame],
        "bookmarks": [{"name": "Start", "time": 0}],
    })
    graph = {
        "workspaces": [
            {
                "id": kind, "name": kind, "type": kind,
                "x": i * 600, "y": 0, "width": 500, "height": 400,
                "tool": {
                    "kind": kind, "settings": {"controls": json.dumps(frame["controls"])},
                    "text": recording if kind == "time-machine"
                    else '[{"name":"frequency","input":"heartRate"}]',
                    "output": "sensor" if kind == "time-machine"
                    else json.dumps(frame["controls"]),
                    "table": frame["table"] if kind == "time-machine" else None,
                },
            }
            for i, kind in enumerate(["signal-loom", "time-machine"])
        ],
        "wires": [],
    }
    response = client.post("/api/graph/import", json=graph)
    assert response.status_code == 200, response.text
    expected = Graph.model_validate(graph).model_dump(mode="json")["workspaces"]
    assert client.get("/api/graph/export").json()["workspaces"] == expected


def test_practical_example_sql_and_python_match_saved_results(tmp_path: Path) -> None:
    client = TestClient(create_app(tmp_path / "graph.json"))
    for name in ["csv-cleanup-report", "receipt-expense-report", "api-response-report"]:
        graph = json.loads((EXAMPLES / f"{name}.json").read_text())["graph"]
        workspaces = {workspace["id"]: workspace for workspace in graph["workspaces"]}
        for workspace in graph["workspaces"]:
            if workspace["type"] != "sql":
                continue
            sources = [
                workspaces[wire["source"]]["tool"]
                for wire in graph["wires"]
                if wire["target"] == workspace["id"]
            ]
            tables = [
                source if source["kind"] == "data-table" else source["table"] for source in sources
            ]
            response = client.post(
                "/api/studio/sql", json={"query": workspace["tool"]["text"], "tables": tables}
            )
            assert response.status_code == 200, response.text
            assert response.json()["table"] == workspace["tool"]["table"]

    graph = json.loads((EXAMPLES / "sensor-analysis.json").read_text())["graph"]
    samples = next(w for w in graph["workspaces"] if w["id"] == "sensor-samples")
    analysis = next(w for w in graph["workspaces"] if w["id"] == "sensor-analysis")
    response = client.post("/api/studio/python", json={
        "code": analysis["tool"]["text"], "timeout": 8,
        "inputs": {"tables": [{
            "name": samples["name"], "columns": samples["tool"]["columns"],
            "rows": samples["tool"]["rows"],
        }]},
    })
    assert response.status_code == 200, response.text
    assert not any(section["error"] for section in response.json()["sections"])
    expected = analysis["tool"]["table"]
    assert response.json()["table"] == {"columns": expected["columns"], "rows": expected["rows"]}


def test_example_embedded_files_are_complete_and_receipt_image_is_readable() -> None:
    for path in EXAMPLES.glob("*.json"):
        graph = json.loads(path.read_text())["graph"]
        for workspace in graph["workspaces"]:
            for entry in workspace["contents"]:
                if not entry["dataUrl"].startswith("data:"):
                    continue
                raw = base64.b64decode(entry["dataUrl"].split(",", 1)[1], validate=True)
                assert len(raw) == entry["size"], f"{path.name}: {entry['name']}"
                if path.stem == "receipt-expense-report":
                    image = Image.open(io.BytesIO(raw))
                    image.load()
                    assert image.size == (600, 300)


def test_examples_import_roundtrip_and_replacement(tmp_path: Path) -> None:
    client = TestClient(create_app(tmp_path / "graph.json"))
    for path in sorted(EXAMPLES.glob("*.json")):
        graph = json.loads(path.read_text())["graph"]
        response = client.post("/api/graph/import", json=graph)
        assert response.status_code == 200, response.text
        loaded = client.get("/api/graph/export").json()
        normalized = Graph.model_validate(graph).model_dump(mode="json")
        assert loaded["workspaces"] == normalized["workspaces"]
        assert loaded["wires"] == graph["wires"]
        assert client.post("/api/graph/import", json=graph).status_code == 200

    # Import explicitly replaces the document, even when IDs have different types.
    replacement = {
        "workspaces": [
            {
                "id": "osc-editor",
                "name": "Now a table",
                "type": "data-table",
                "x": 0,
                "y": 0,
                "width": 500,
                "height": 500,
            }
        ],
        "wires": [],
    }
    assert client.post("/api/graph/import", json=replacement).status_code == 200
    assert len(client.get("/api/graph").json()["workspaces"]) == 1


def test_voice_expense_example_pipeline(tmp_path: Path) -> None:
    client = TestClient(create_app(tmp_path / "graph.json"))
    graph = json.loads((EXAMPLES / "voice-expense-detective.json").read_text())["graph"]
    workspaces = {workspace["id"]: workspace for workspace in graph["workspaces"]}
    assert workspaces["expense-transform"]["autoUpdate"] is True
    assert workspaces["expense-sql"]["autoUpdate"] is True
    assert workspaces["expense-selection"]["autoUpdate"] is True
    records = json.loads(workspaces["expense-ai"]["tool"]["output"])["expenses"]
    table = workspaces["expense-transform"]["tool"]["table"]
    assert [[str(record[column]) for column in table["columns"]] for record in records] == table[
        "rows"
    ]
    response = client.post(
        "/api/studio/sql",
        json={"query": workspaces["expense-sql"]["tool"]["text"], "tables": [table]},
    )
    assert response.status_code == 200
    assert response.json()["table"] == workspaces["expense-sql"]["tool"]["table"]


def test_invalid_import_preserves_current_graph(tmp_path: Path) -> None:
    client = TestClient(create_app(tmp_path / "graph.json"))
    graph = json.loads((EXAMPLES / "oscillator-lab.json").read_text())["graph"]
    assert client.post("/api/graph/import", json=graph).status_code == 200
    before = client.get("/api/graph").json()
    graph["wires"][0]["target"] = "missing"
    assert client.post("/api/graph/import", json=graph).status_code == 422
    assert client.get("/api/graph").json() == before
    assert client.post("/api/graph/import", json={"workspaces": [], "wires": []}).status_code == 200
    assert client.get("/api/graph").json()["workspaces"] == []
