import json
from pathlib import Path

from fastapi.testclient import TestClient

from app.main import create_app


def config(**overrides) -> dict:
    base = {
        "version": 1,
        "routes": [
            {
                "id": "health",
                "method": "GET",
                "path": "/health",
                "status": 200,
                "body": '{"status":"ok","method":"{{method}}"}',
                "contentType": "application/json",
                "headers": {},
                "delayMs": 0,
            },
            {
                "id": "user",
                "method": "GET",
                "path": "/users/:id",
                "status": 200,
                "body": '{"id":"{{id}}","query":"{{query.tab}}"}',
                "contentType": "application/json",
                "headers": {},
                "delayMs": 0,
            },
            {
                "id": "hook",
                "method": "POST",
                "path": "/webhook",
                "status": 201,
                "body": '{"type":"{{body.type}}"}',
                "contentType": "application/json",
                "headers": {},
                "delayMs": 0,
            },
        ],
        "latencyMs": 0,
        "jitterMs": 0,
        "failureRate": 0,
        "failureStatus": 500,
        "dropRate": 0,
        "responseMode": "template",
        "sourceId": "",
        "dynamicText": "",
        "ollamaModel": "",
        "ollamaSystem": "",
        "ollamaTemperature": 0.7,
        "pythonTimeout": 8,
    }
    base.update(overrides)
    return base


def client_for(tmp_path: Path) -> TestClient:
    return TestClient(create_app(tmp_path / "graph.json"))


def test_mock_server_matches_routes_records_events_and_goes_offline(tmp_path: Path) -> None:
    client = client_for(tmp_path)
    response = client.post("/api/studio/mock/ws-1", json=config())
    assert response.status_code == 200, response.text
    assert response.json()["online"] is True

    health = client.get("/mock/ws-1/health")
    assert health.status_code == 200
    assert health.json() == {"status": "ok", "method": "GET"}

    user = client.get("/mock/ws-1/users/42", params={"tab": "activity"})
    assert user.status_code == 200
    assert user.json() == {"id": "42", "query": "activity"}

    hook = client.post("/mock/ws-1/webhook", json={"type": "charge.succeeded"})
    assert hook.status_code == 201
    assert hook.json() == {"type": "charge.succeeded"}

    events = client.get("/api/studio/mock/ws-1/events").json()
    assert events["online"] is True
    assert len(events["events"]) == 3
    first = events["events"][0]
    assert first["method"] == "GET"
    assert first["path"] == "/health"
    assert first["status"] == 200
    assert first["matched"] is True
    assert first["routeId"] == "health"
    assert first["responseBody"] == '{"status":"ok","method":"GET"}'
    hook_event = events["events"][-1]
    assert json.loads(hook_event["body"]) == {"type": "charge.succeeded"}
    assert hook_event["headers"]["content-type"] == "application/json"

    newer = client.get("/api/studio/mock/ws-1/events", params={"after": first["id"]}).json()
    assert newer["seq"] == events["seq"]
    assert [event["id"] for event in newer["events"]] == [2, 3]

    assert client.delete("/api/studio/mock/ws-1").json()["online"] is False
    offline = client.get("/mock/ws-1/health")
    assert offline.status_code == 503
    assert offline.json()["error"] == "Mock server is offline"


def test_mock_server_reports_unmatched_routes_and_handles_preflight(tmp_path: Path) -> None:
    client = client_for(tmp_path)
    client.post("/api/studio/mock/ws-2", json=config())

    missing = client.get("/mock/ws-2/missing")
    assert missing.status_code == 404
    assert missing.json()["path"] == "/missing"

    preflight = client.options(
        "/mock/ws-2/missing",
        headers={
            "Origin": "http://localhost:3000",
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "content-type",
        },
    )
    assert preflight.status_code in (200, 204)
    assert preflight.headers["access-control-allow-origin"] in ("*", "http://localhost:3000")

    events = client.get("/api/studio/mock/ws-2/events").json()["events"]
    assert len(events) == 1
    assert events[0]["matched"] is False
    assert events[0]["status"] == 404


def test_mock_server_injects_failures_drops_and_chaos_latency(tmp_path: Path) -> None:
    client = client_for(tmp_path)
    client.post("/api/studio/mock/ws-3", json=config(failureRate=100, failureStatus=429))
    limited = client.get("/mock/ws-3/health")
    assert limited.status_code == 429
    assert limited.headers["retry-after"] == "1"
    assert limited.json()["error"] == "Injected failure"

    client.post("/api/studio/mock/ws-3", json=config(dropRate=100))
    dropped = client.get("/mock/ws-3/health")
    assert dropped.status_code == 444
    assert dropped.headers["x-indigoq-dropped"] == "1"

    client.post("/api/studio/mock/ws-3", json=config(latencyMs=5, jitterMs=5))
    slow = client.get("/mock/ws-3/health")
    assert slow.status_code == 200
    events = client.get("/api/studio/mock/ws-3/events").json()["events"]
    assert events[0]["status"] == 429
    assert events[1]["dropped"] is True
    assert events[1]["status"] == 0
    assert events[2]["latencyMs"] >= 5


def test_mock_server_runs_python_for_dynamic_bodies(tmp_path: Path) -> None:
    client = client_for(tmp_path)
    code = "print(json.dumps({'echo': request['body']['name'], 'method': request['method']}))"
    response = client.post(
        "/api/studio/mock/ws-4",
        json=config(responseMode="python", dynamicText=code, pythonTimeout=10),
    )
    assert response.status_code == 200, response.text
    result = client.post("/mock/ws-4/webhook", json={"name": "Ada"})
    assert result.status_code == 201
    assert result.json() == {"echo": "Ada", "method": "POST"}


def test_mock_server_validates_config_and_replay_targets(tmp_path: Path) -> None:
    client = client_for(tmp_path)
    bad = config(routes=[{**config()["routes"][0], "status": 999}])
    assert client.post("/api/studio/mock/ws-5", json=bad).status_code == 422
    assert client.post(
        "/api/studio/mock/ws-5/replay",
        json={"target": "ftp://nope", "speed": 1},
    ).status_code == 422
    client.post("/api/studio/mock/ws-5", json=config())
    empty = client.post(
        "/api/studio/mock/ws-5/replay",
        json={"target": "http://127.0.0.1:9", "speed": 1},
    )
    assert empty.status_code == 422
    assert "Record at least one request" in empty.json()["detail"]
