# indigoQ agent orientation

Read this first instead of rediscovering the repository. indigoQ is an infinite
canvas for wiring small data tools together. The graph and tool state persist
through a small FastAPI backend.

## Layout

- `frontend/` — Next.js 16 + React 19 canvas UI (TypeScript, App Router).
  - `frontend/AGENTS.md` — read this before changing Next-specific config or APIs.
  - `src/components/CanvasBoard.tsx` — canvas, workspaces, wires, type picker.
  - `src/components/Workspace.tsx` — dispatches a workspace type to its component.
  - `src/components/workspaceTypes.ts` — **the registry**; every workspace is registered here.
  - `src/components/StudioKit.tsx` — `useStudio`, `StudioShell`, `SourceSelect`.
  - `src/lib/types.ts` — `StudioKind`, `StudioState`, graph types.
  - `src/lib/studio.ts` — `STUDIO_NAMES`, `studioDefault`, controls helpers.
  - `src/lib/workspaceData.ts` — resolves text/table/files for downstream consumers.
  - `src/lib/studioRuntime.ts` — in-page live outputs (`publishLive` / `connectedControls`).
  - `src/components/DashboardWorkspace.tsx` — downstream live table/text/chart view.
  - `src/lib/workspaceRegistry.ts` — typed workspace props and capability filtering.
  - `tests/workspaceData.test.mjs` — Node test suite that transpiles TS helpers.
- `backend/` — FastAPI + Pydantic, atomic JSON graph store.
  - `backend/app/models.py` — `StudioKind` and `StudioState` validation.
  - `backend/app/studio.py` — HTTP/SQL helper endpoints.
  - `backend/tests/` — pytest suite.
- `docs/` — user docs. `docs/WORKSPACES.md` is the workspace reference.
- `scripts/build-site.mjs` — generates the static guide site.

## Quick lookup

| Need to change… | Start here |
| --- | --- |
| Canvas, pan/zoom, wires, type picker | `frontend/src/components/CanvasBoard.tsx` |
| A workspace's UI | `frontend/src/components/<Name>Workspace.tsx` |
| Workspace registration or wire capabilities | `frontend/src/components/workspaceTypes.ts`, `src/lib/workspaceRegistry.ts` |
| Saved tool state / debounce | `frontend/src/components/useToolState.ts`, `src/lib/studio.ts` |
| Live in-page output to Dashboard | `frontend/src/lib/studioRuntime.ts`, `src/components/DashboardWorkspace.tsx` |
| Resolving text/table/files from a source | `frontend/src/lib/workspaceData.ts` |
| Backend save/import validation | `backend/app/models.py`, `backend/tests/` |
| User-facing feature docs | `README.md`, `docs/WORKSPACES.md`, `backend/README.md` |

## Common pitfalls

- Registering a component is not enough. The `StudioKind` union, `STUDIO_NAMES`,
  backend `StudioKind` literal, registry entry, and docs must all agree or saved
  graphs fail to round-trip.
- Do not touch `window`, `navigator`, timers, or hardware during render/import.
  Node tests transpile helpers directly, and hardware access must follow a click.
- Separate live data from saved data: `publishLive` for high-frequency consumers,
  `app.patch` for persisted snapshots. Always `clearLive(id)` on unmount.
- This Next.js version has breaking changes. Read `frontend/AGENTS.md` and the
  relevant guide under `frontend/node_modules/next/dist/docs/` before editing
  Next config or App Router APIs.
- Existing examples in `frontend/public/examples/` are validated by backend
  round-trip tests and frontend graph tests; keep them loadable.

## Commands

```bash
moon run :setup          # install frontend + backend deps
moon run :dev            # frontend :3000, API :8787
moon run frontend:dev
moon run backend:dev

cd frontend && pnpm test        # Node helper tests
cd frontend && pnpm typecheck
cd frontend && pnpm lint
cd backend && uv run pytest
```

Run the frontend lint, typecheck, and tests after frontend changes. Run pytest
after backend model/schema changes. Do not claim a task is done before these pass.

## Adding a workspace type

Copy the pattern; all of these touch points are required:

1. Create `frontend/src/components/<Name>Workspace.tsx` using
   `useStudio(props, "<kind>")` and `StudioShell`.
2. Register it in `frontend/src/components/workspaceTypes.ts` with `type`,
   `name`, `description`, `inputs`, `outputs`, and `component`.
3. Add the kind to `StudioKind` in `frontend/src/lib/types.ts`.
4. Add a display name in `STUDIO_NAMES` in `frontend/src/lib/studio.ts` (and a
   default in `studioDefault` if it needs starter text).
5. Add the kind to the `StudioKind` literal in `backend/app/models.py`; otherwise
   saved graphs fail validation.
6. Add tests for pure helpers in `frontend/tests/workspaceData.test.mjs`.
7. Update `README.md`, `docs/WORKSPACES.md`, and `backend/README.md` when the
   workspace is user-facing.

`BLE Explorer` (`frontend/src/components/BleExplorerWorkspace.tsx` and
`frontend/src/lib/ble.ts`) is a good recent reference for a browser hardware
workspace; `UsbDebugWorkspace.tsx` is the WebUSB model.

## Workspace conventions

- Tool state is `{ kind, settings, text, output, table?, files? }`. Use
  `app.patch(...)` for saved state; `settings` values must be
  `string | number | boolean`.
- `useToolState` debounces saves by 500 ms. For high-frequency readings, call
  `publishLive(id, { text, table })` for immediate in-page consumers and patch
  saved state on a slower interval (BLE Explorer uses 1 s).
- `DashboardWorkspace` reads `liveOutput(source.id)` before saved state, so live
  tables/text appear without persisting every sample.
- Output capabilities are declared in the registry. Wire compatibility is based
  on `inputs`/`outputs`: `files`, `text`, `table`, `controls`.
- `workspaceText` and `workspaceTable` are the canonical ways to read a source.
- Tool components must clean up on unmount: timers, subscriptions, audio,
  workers, hardware connections, and `clearLive(id)` for live outputs.
- No code comments unless they are essential.

## Browser hardware APIs

- WebUSB/Web Bluetooth are not in TypeScript's DOM lib. Declare minimal local
  interfaces with `declare global { interface Navigator { ... } }`.
- Detect support with `useSyncExternalStore` and a `navigator.<api>` getter.
- Hardware access starts only after an explicit user click. Never scan/connect
  on graph load or on initial render.
- Handle disconnect events, stop notifications, remove listeners, and disconnect
  GATT/USB in the unmount cleanup.
- Document Chrome/Edge + localhost/HTTPS requirements in the UI and docs.

## Persistence and tests

- Graph state is validated by Pydantic on save/import. Any new tool kind must be
  in `backend/app/models.py` before it can round-trip.
- Files are data URLs or backend-served URLs; exports embed non-data URLs.
- Node tests load TS helpers by transpiling them, so pure helpers must not touch
  `window`/`navigator` at import time. Keep browser code in components.
- Backend example round-trip tests iterate `frontend/public/examples/*.json`; new
  example files are validated automatically.
