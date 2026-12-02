from pathlib import Path
from types import SimpleNamespace

from fastapi.testclient import TestClient

from app import bluetooth
from app.main import create_app


def test_scan_devices_sorts_and_normalizes(monkeypatch, tmp_path: Path) -> None:
    class FakeScanner:
        @staticmethod
        async def discover(timeout: float, return_adv: bool) -> dict:
            assert timeout == 2.0
            assert return_adv is True
            return {
                "missing": (
                    SimpleNamespace(name=None, address="AA:BB", rssi=-80),
                    SimpleNamespace(local_name=None, rssi=None, service_uuids=None),
                ),
                "named": (
                    SimpleNamespace(name="Zeta", address="CC:DD", rssi=-40),
                    SimpleNamespace(
                        local_name=None,
                        rssi=-40,
                        service_uuids=["0000180d-0000-1000-8000-00805f9b34fb"],
                    ),
                ),
                "local": (
                    SimpleNamespace(name="", address="EE:FF", rssi=-60),
                    SimpleNamespace(local_name="Alpha", rssi=-60, service_uuids=[]),
                ),
            }

    monkeypatch.setattr(bluetooth, "BleakScanner", FakeScanner)
    client = TestClient(create_app(tmp_path / "graph.json"))

    response = client.get("/api/studio/bluetooth/scan", params={"timeout": 2})

    assert response.status_code == 200, response.text
    devices = response.json()["devices"]
    assert [device["name"] for device in devices] == ["Zeta", "Alpha", "Unnamed device"]
    assert devices[0]["uuids"] == ["0000180d-0000-1000-8000-00805f9b34fb"]
    assert devices[2]["address"] == "AA:BB"


def test_scan_reports_unavailable_and_failed(monkeypatch, tmp_path: Path) -> None:
    client = TestClient(create_app(tmp_path / "graph.json"))

    monkeypatch.setattr(bluetooth, "BleakScanner", None)
    response = client.get("/api/studio/bluetooth/scan")
    assert response.status_code == 503
    assert "bleak" in response.json()["detail"]

    class BrokenScanner:
        @staticmethod
        async def discover(timeout: float, return_adv: bool) -> dict:
            raise OSError("Bluetooth is off")

    monkeypatch.setattr(bluetooth, "BleakScanner", BrokenScanner)
    response = client.get("/api/studio/bluetooth/scan")
    assert response.status_code == 503
    assert "Bluetooth is off" in response.json()["detail"]
