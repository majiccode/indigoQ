"""Best-effort BLE scanning from the machine running the indigoQ backend."""

from __future__ import annotations

import asyncio

from fastapi import APIRouter, HTTPException, Query

try:
    from bleak import BleakScanner
except ImportError:  # pragma: no cover - optional packaging/runtime fallback
    BleakScanner = None  # type: ignore[assignment]

router = APIRouter(prefix="/api/studio/bluetooth")


@router.get("/scan")
async def scan_devices(timeout: float = Query(default=4.0, ge=1.0, le=10.0)) -> dict:
    if BleakScanner is None:
        raise HTTPException(503, "BLE scanning requires the bleak package")
    try:
        discovered = await asyncio.wait_for(
            BleakScanner.discover(timeout=timeout, return_adv=True),
            timeout=timeout + 2,
        )
    except TimeoutError as error:
        raise HTTPException(504, "Bluetooth scan timed out") from error
    except Exception as error:  # bleak raises platform-specific errors and OSError
        raise HTTPException(503, f"Bluetooth scan failed: {error}") from error

    devices = []
    for address, (device, advertisement) in discovered.items():
        name = getattr(device, "name", None) or getattr(advertisement, "local_name", None)
        rssi = getattr(advertisement, "rssi", None)
        if rssi is None:
            rssi = getattr(device, "rssi", None)
        devices.append(
            {
                "id": address,
                "address": getattr(device, "address", address),
                "name": name or "Unnamed device",
                "rssi": rssi,
                "uuids": list(getattr(advertisement, "service_uuids", None) or []),
            }
        )
    devices.sort(
        key=lambda item: (
            item["rssi"] is None,
            -(item["rssi"] or -999),
            item["name"].lower(),
        )
    )
    return {"devices": devices[:60], "timeout": timeout}
