# Install indigoQ

indigoQ is a local web app. The pre-built bundles include the frontend, the
backend, and Python itself. You do **not** need Python, Node, pnpm, moon, or uv.
Ollama and its models are optional and installed separately.

## One-line install

### macOS or Linux

```sh
curl -fsSL https://github.com/majiccode/indigoQ/releases/latest/download/install.sh | sh
~/.local/bin/indigoq
```

Then open <http://127.0.0.1:8787>. Keep the terminal running; press `Ctrl+C` to stop.

The installer detects your OS and architecture, installs to `~/.local/indigoq`,
creates a launcher at `~/.local/bin/indigoq`, and removes the macOS quarantine
flag so the unsigned bundle can run.

Run `~/.local/bin/indigoq` each time you want to start the app. This works without
adding the launcher directory to your `PATH`. If you set `INDIGOQ_BIN_DIR`, use
the launcher path printed by the installer instead.

### Windows

```powershell
irm https://github.com/majiccode/indigoQ/releases/latest/download/install.ps1 | iex
indigoq
```

Then open <http://127.0.0.1:8787>. The installer installs to
`%LOCALAPPDATA%\indigoQ`, adds its `bin` folder to your user `PATH`, removes the
Mark-of-the-Web from the bundle, and creates a Start Menu shortcut.

Restart your terminal after installation if `indigoq` is not found.

### Install options

| Variable | Applies to | Purpose |
|---|---|---|
| `INDIGOQ_VERSION` | both | Install a specific version, e.g. `0.1.2` |
| `INDIGOQ_INSTALL_DIR` | both | Override the application install directory |
| `INDIGOQ_BIN_DIR` | macOS/Linux | Override where the `indigoq` launcher is created |
| `INDIGOQ_ARCHIVE` | both | Install from a local archive instead of downloading |

Examples:

```sh
INDIGOQ_VERSION=0.1.2 sh install.sh
INDIGOQ_INSTALL_DIR="$HOME/Applications/indigoQ" sh install.sh
```

## Manual install

Download the archive for your platform from
<https://github.com/majiccode/indigoQ/releases/latest>:

| Platform | Asset |
|---|---|
| macOS Apple Silicon | `indigoQ-<version>-darwin-arm64-server.tar.gz` |
| macOS Intel | `indigoQ-<version>-darwin-x64-server.tar.gz` |
| Linux x64 | `indigoQ-<version>-linux-x64-server.tar.gz` |
| Windows x64 | `indigoQ-<version>-win32-x64-server.zip` |

Extract **the entire directory**, keeping `_internal` beside the executable.

- **macOS/Linux:** run `./Start indigoQ.command`, or run `./indigoq-server` in a terminal.
- **Windows:** run `Start indigoQ.cmd`.

A browser opens at <http://127.0.0.1:8787>.

### If macOS blocks a manually downloaded copy

The bundles are not Apple Developer ID signed or notarized. The one-line
installer avoids this by downloading with `curl` and removing the quarantine
attribute. If you downloaded an archive with a browser instead, remove the
quarantine flag from the extracted directory:

```sh
xattr -dr com.apple.quarantine indigoQ-<version>-darwin-arm64-server
./indigoQ-<version>-darwin-arm64-server/Start\ indigoQ.command
```

Only do this for a download you trust from this repository.

### If Windows blocks a manually downloaded copy

Unblock the archive before extracting it:

```powershell
Unblock-File .\indigoQ-<version>-win32-x64-server.zip
```

Or unblock the extracted files:

```powershell
Get-ChildItem .\indigoQ-<version>-win32-x64-server -Recurse | Unblock-File
```

Then run `Start indigoQ.cmd`.

## Running and data

Options: `--port 9000`, `--port 0` (available port), `--no-browser`,
`--host 0.0.0.0`. Defaults bind only to your machine. The application is intended
for a single user and has no login; keep it on loopback or a trusted private
network.

Data is stored outside the install directory:

| System | Default graph location |
|---|---|
| macOS | `~/Library/Application Support/indigoQ/graph.json` |
| Windows | `%APPDATA%/indigoQ/graph.json` |
| Linux | `${XDG_DATA_HOME:-~/.local/share}/indigoQ/graph.json` |

Set `INDIGOQ_DATA_FILE` to override the graph path. Use **Save JSON / Load JSON**
to move work between machines.

Uploaded and generated files are stored as binaries next to the graph, in
`files/ws-<workspace-id>/<content-hash>`. The graph stores file metadata and a URL
reference, rather than base64 contents. Each workspace owns its own folder;
removing a file deletes its binary when no other entry in that workspace uses it,
and deleting a workspace removes its folder. Identical files in other workspaces
are retained. Existing base64 graphs migrate automatically on first load.

For a filesystem backup, copy **both `graph.json` and the `files/` directory**.
**Save JSON** produces a portable, self-contained export by embedding files in the
download only; importing it restores binary storage. In development the default
location is `backend/data/graph.json`, with binaries in `backend/data/files/`.

FileWorkspace offers **Grid** and **List** views. List shows file name, type, and
size. Use the trash icon on a file to remove it.

## Try the creative workspaces

First launch opens an empty canvas. Right-drag to draw a workspace, or choose
**Graph files → Examples** for a ready-wired project. Existing saved canvases
load normally.

Try **Aurora Instrument** to replay a saved gesture performance through Signal
Loom into a luminous display and optional synth. Click **Play** in Performance
Tape and, for sound, **Start audio** in Soft Synth. **Thermal Detective** replays
a synthetic overheating incident with bookmarks, historical tables, and a
hysteresis alarm. Both include editable controls and saved recordings; no
hardware or AI is required. **New recording** replaces the demo capture.

See the [Signal Loom and Time Machine reference](WORKSPACES.md#signal-loom) for
mapping settings, recording limits, and import/export details.

Open the file-menu icon in the app header and choose **Examples → Creative
Workshop**. Save your current canvas before loading an example, because it
replaces the graph.

- **Electronic Workshop:** arrange parts, connect pins, run basic connectivity
  checks, and export circuit JSON or a text planning package.
- **3D Modeler → World Builder:** edit meshes, publish model snapshots, place
  instances, and export a scene containing geometry and transforms.
- **Data Table → ASCII Art → Document Preview:** publish character sparklines;
  connect an image FileWorkspace to try ASCII or Braille conversion.
- **TextEditor → Ambient Mood → Dashboard:** inspect mood controls or switch
  between automatic analysis and manual values.
- **USB Debug:** connect compatible hardware, explore interfaces and alternate
  settings, claim an interface, and read/send endpoint data.
- **BLE Explorer:** connect a Bluetooth Low Energy peripheral, subscribe to GATT
  notifications, and stream heart rate, temperature, and battery readings.

See the [workspace reference](https://github.com/majiccode/indigoQ/blob/main/docs/WORKSPACES.md)
for JSON formats, controls, persistence, and export behavior. Circuit checks are
connectivity checks; the planning package is not a fabrication-ready PCB export.

### Browser support

The circuit, model, scene, and ASCII tools need no extra runtime or Ollama model.
USB Debug requires WebUSB and BLE Explorer requires Web Bluetooth, both in a
compatible Chrome/Edge browser and a secure context, such as the default
`http://127.0.0.1:8787` or HTTPS. An ordinary HTTP address on another machine may
not expose these APIs.

Device access requires a browser chooser approval and an available interface.
BLE Explorer can fall back to a backend scan when Chrome's experimental scan API
is unavailable; that scan uses the Bluetooth adapter of the machine running the
backend and may trigger an operating-system Bluetooth permission prompt. On
Windows, a USB interface may need a WinUSB or libusbK driver. **Stop Read**
prevents further queued reads; a pending transfer may wait for device data.
**Disconnect** closes the device. Graph loading does not reconnect USB hardware
or start reads, spin, or AI generation.

## Ollama (optional)

Portable builds connect to Ollama at `http://127.0.0.1:11434`.
Install Ollama separately, then pull a model, for example:

```sh
ollama pull llama3.2
```

Set `OLLAMA_BASE_URL` to use a different Ollama server.

## Verify downloads

The release includes `SHA256SUMS.txt`. Check the downloaded asset against it:

```sh
shasum -a 256 indigoQ-*.tar.gz # macOS
sha256sum indigoQ-*.tar.gz     # Linux
```

Windows PowerShell:

```powershell
Get-FileHash .\indigoQ-*.zip -Algorithm SHA256
```

## Build and publish from source

Install Node 22+, pnpm 10.33.2, uv 0.11+, Git, and GitHub CLI. Authenticate with
`gh auth login`. Build the portable bundle for the current machine:

```sh
node scripts/build-release.mjs --build-only
```

Outputs are in `dist/`. Cross-platform bundles are built on their native GitHub
runners. From a clean, up-to-date `main` branch, publish a new version with:

```sh
./release.sh
```

This command reads the current version and bumps the patch version automatically
(for example, `0.1.4` → `0.1.5`). Commit your application changes first. No manual
tag creation or selection in GitHub Actions is needed.

```sh
./release.sh minor       # 0.1.4 → 0.2.0
./release.sh major       # 0.1.4 → 1.0.0
./release.sh 1.2.3       # Choose an explicit version
./release.sh --dry-run   # Preview the plan without changing anything
./release.sh --no-wait   # Start the builds and return immediately
```

The script runs checks, updates application versions and the Python lockfile,
commits changed version files, creates an annotated tag, and atomically pushes
main and the tag to origin. GitHub Actions builds and tests the macOS arm64/x64,
Linux x64, and Windows x64 bundles, then publishes the GitHub release with the
bundles, one-line installers, these instructions, and checksums. No signing
credentials are required. By default it waits for the workflow to complete and
prints the release URL. If a GitHub build fails after the tag was pushed, fix the
failure and re-run the failed jobs in Actions, or make a fix and release a new
patch version. To watch an existing run, use `gh run watch`.
