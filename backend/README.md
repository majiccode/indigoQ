# indigoQ API

FastAPI service that persists the workspace graph to `data/graph.json`.

```bash
uv sync
uv run uvicorn app.main:app --reload --port 8787
```

## Graph and tool API

`slide-show` stores layout choices in `settings["tpl:<index>"]` and named inline
source bindings as JSON strings in `settings["binding:<name>"]` (workspaceId,
view, optional fileId). Its browser renderer resolves connected text, tables,
charts and published image files. The portable example includes an actual Python
3D figure; presentation does not execute Python automatically.

`state-store` uses shared studio state: machine definitions in `text`, current
control values in `output`, the last 200 transitions in `table`, and a paused
runtime snapshot in `settings.snapshot`. Evaluation runs in the browser and never
starts automatically on graph load.

Ollama saved state accepts `think` (default false); generation requests optionally
forward it to the local model server. Generation uses a 10-minute keep-alive and
unbuffered NDJSON with no-cache headers. Voice-follow sessions and streamed answer
IDs remain in-page state; completed/partial answers use normal tool persistence.

- `GET /api/health`: health check.
- `GET/PUT/DELETE /api/graph`: read, replace, or clear the stored graph.
- `POST /api/graph/import`: validate and replace a complete graph.
- `GET /api/graph/export`: export a portable graph with embedded files.
- `PUT /api/workspaces/{id}/tool`: save tool settings, drafts, and published outputs.
- `GET /api/studio/bluetooth/scan`: best-effort BLE discovery through `bleak` on
  the backend host. Returns name, address, RSSI, and advertised service UUIDs.
  Browsers still use Web Bluetooth for GATT connection and subscriptions.
- `POST/DELETE /api/studio/mock/{workspace}`: configure or take a Contract & Traffic
  Mocker server offline. Requests are served from `/mock/{workspace}/{path}`.
- `GET /api/studio/mock/{workspace}/events?after=N`: poll captured requests.
  `POST .../clear` empties the capture and `POST .../replay` resends events.

The schema includes `ascii-art`, `ambient-mood`, `beatbox`, `chiptune`, `fft`,
`usb-debug`, `ble-explorer`, `signal-loom`, `time-machine`,
`electronic-workspace`, `ffmpeg`, `model-workspace`, `world-workspace`,
`python-sandbox`, `slide-show`, `contract-mocker`, and `rotoscope`. They
use the shared studio state: `kind`, `settings`, `text`, `output`, optional
`table`, and `files`.
Circuit/model/scene drafts live in `text`; explicit exports publish snapshots in
`output` and `files`. Python Sandbox code and section results live in `text` and
`settings.results`; captured images are stored in `files`. Beatbox keeps its
track/mixer configuration in `text` and recorded WebM/Opus loops plus the mixed
WAV export in `files`; all audio capture, looping, and mixing run in the browser.
Chiptune keeps its song JSON in `text` and rendered WAV exports in `files`;
synthesis and playback run in the browser. FFT keeps display settings in
`settings`, its latest published frequency/level table in `table`, and a text
summary in `output`; live audio is read in-page and is never persisted.

Signal Loom mapping definitions live in `text` and mapped control values in
`output`. Time Machine stores its versioned recording and bookmarks in `text`,
the selected frame's text/table in `output`/`table`, and selected controls in
`settings.controls` (JSON). Exported recordings appear in `files`. Both execute
in the browser; recording and playback sessions are transient.

`POST /api/studio/python` runs code in a separate process with a temporary
working directory, CPU/time/size limits, and audit-hook blocks for network,
subprocess, and out-of-workdir writes. It captures stdout, stderr, tables, and
matplotlib/PIL images per `# %%` section. Packages include numpy, matplotlib,
and Pillow.

`POST /api/studio/ffmpeg` shells out to the local FFmpeg binary to transcode an
input media file (base64 data URL). Supported operations are extract-audio,
convert-audio, convert-video, and trim, with output formats MP3/WAV/AAC/OGG/FLAC
for audio and MP4/WebM/MKV for video. It returns the result as a base64 data URL.
Requires the `ffmpeg` binary on the backend host; returns 503 if it is missing.

`POST /api/studio/rotoscope/detect` accepts a base64 video data URL, a frame
time, and segmentation settings. It extracts and processes only that frame for a
fast preview and returns detected polygons for the current frame. Motion mode
uses foreground/background color models guided by `focusX`, `focusY`,
`focusWidth`, `focusHeight`, `subjectThreshold`, and `centerBias`; the UI exposes
these as subject-framing controls with center-subject defaults. Requires
`ffmpeg` and `ffprobe`; returns 503 if they are missing.

`POST /api/studio/rotoscope/analyze` accepts a base64 video data URL, a clip
window, and segmentation settings. It samples frames with local `ffmpeg`,
estimates a background, finds moving/contrasting regions (or edge-enclosed
shapes), simplifies contours, and tracks objects across frames with numpy and
Pillow. The response contains per-frame polygon rings grouped by tracked object
for the browser to delta-encode into `.roto` and export as a self-contained HTML
player. Requires `ffmpeg` and `ffprobe`; returns 503 if they are missing. Any
clip length is accepted; frames are streamed through analysis to keep memory
bounded, and extraction time scales with clip duration. Very long clips take
longer and produce larger `.roto` files; lower Sample FPS or Max edge for faster
processing.

Image conversion, mood analysis, circuit editing, 3D rendering, and WebUSB run
in the browser. Web Bluetooth GATT access and BLE subscriptions also run in the
browser; `GET /api/studio/bluetooth/scan` is an optional discovery fallback when
the experimental browser scan API is unavailable. Device handles, BLE
subscriptions, and animation sessions are not stored in graph JSON. The backend
validates graph types/references and persists saved state and files. See the
[workspace reference](../docs/WORKSPACES.md) for formats and behavior.

## Verification

```bash
uv run pytest
uv run ruff check .
```

Graph import tests validate and roundtrip every JSON in
`frontend/public/examples/`, including Creative Workshop.
