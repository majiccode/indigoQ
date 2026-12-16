# Creative workspace reference

Load **Examples → Creative Workshop** for a ready-wired canvas with the six new
tools, a sample model and scene, table-to-art workflow, mood controls, and an
Export Files workspace. Each tool is also available from the workspace picker.

## Quick workflow map

| Start with | Connect to | Result |
| --- | --- | --- |
| FileWorkspace images or Data Table | ASCII Art → Document Preview | Published character art and TXT files |
| TextEditor or table data | Ambient Mood → Dashboard / HTML Playground | Named mood controls |
| Circuit parts or imported circuit JSON | Electronic Workshop → FileWorkspace | Circuit JSON or text planning notes |
| Sample meshes or model JSON | 3D Modeler → World Builder → FileWorkspace | Reusable models and self-contained scenes |
| Browser-approved USB device | USB Debug → Document Preview / Ollama | Published traffic log |
| Browser-approved BLE peripheral | BLE Explorer → Dashboard / Chart Studio | Live sensor table and log |
| TextEditor code + text/table inputs | Python Sandbox → Data Table / Ollama / FileWorkspace | Section outputs, tables, and matplotlib/PIL images |
| Shared Controls + TextEditor/Ollama/Python Sandbox | Contract & Traffic Mocker → Chart Studio / Data Table / Dashboard | Mock API traffic, chaos, and dynamic responses |
| Chiptune Tracker audio / numeric table or text | FFT Analyzer → Data Table / Chart Studio | Realtime audio spectrum or static numeric FFT |

Edits to circuits, model geometry, scene instances, and tool settings are saved
with the graph. Export/publish actions create explicit downstream snapshots and
save files into outgoing connected FileWorkspaces.

Use the header's **Save JSON** for the complete canvas, including connections,
drafts, settings, and files. Tool-specific exports save only the selected design
or published result. **Load JSON** in the header replaces the canvas; import/drop
actions inside a workspace affect that tool instead.

## Live spoken translation

Load **Examples → Live Translator** for **Speech to Text → Ollama → Text to
Speech**, configured for English → French. Keep the canvas open so all three
live workspaces remain mounted; opening only one fullscreen stops the others.

1. Select the input language in the microphone workspace. In Ollama Instructions,
   specify the target language and ask for translation only, not answers.
2. Choose a small, fast multilingual model. **Enable model thinking** defaults
   off to reduce latency. The proxy requests a 10-minute model keep-alive.
3. Choose an installed target-language voice in Text to Speech and click **Follow**.
4. Click **Enable Voice follow** in Ollama, then **Record** in Speech to Text.
   After 0.9 seconds without recognition updates, fresh finalized speech is sent.
   Interim corrections appear in the prompt but are never submitted.

Each turn replaces the prompt and clears it when finished; it does not resend
the accumulated transcript. Connected Speech to Text sources are excluded from
context during Voice follow, even if checked, so transcript history cannot be
accidentally translated again. Other selected reference context remains available.
Speech received during generation waits for that answer to finish. Translated
sentences play as the answer streams; the remaining tail plays on completion.
Following recognizes new generation sessions even when two answers are identical.
Ordinary document Follow still reads appended text without replaying replacements.

Use headphones to keep listening while speaking. With speakers, optionally enable
**Ignore recognition during spoken playback** in Speech to Text; this also ignores
your voice during playback. Recognition may use your browser's network speech
service. Translation speed depends on the local model and machine; this is
phrase-by-phrase translation rather than zero-delay simultaneous interpretation.

**Disable Voice follow** stops automatic submissions. **Stop generation** also
cancels the active request and retains partial output. Text to Speech **Stop**
cancels playback and Follow. These sessions never auto-start when loading a graph.
Run and Stop generation are separate buttons to avoid accidental cancellation.
Stalled requests report an error after 3 minutes waiting for first data or 90
seconds between stream updates. Thinking tokens are status only, never spoken.

## State Store

**StateStoreWorkspace** (`state-store`, displayed as **State Store**) gives a
workflow named states and conditional transitions. Load **Examples → Greenhouse
Guardian**, click **Start**, and raise the sensor temperature to watch a normal /
warning / alarm controller change its fan and alarm outputs.

Connect controls, a table (latest row), or JSON/text and select a source. Each
state has a unique identifier, hex color, and scalar output controls. Click a
state card to enter it manually. **Edit state machine** accepts JSON:

```json
{
  "initial": "idle",
  "states": [
    { "name": "idle", "color": "#65c9a5", "outputs": { "enabled": false } },
    { "name": "active", "color": "#c8a4ff", "outputs": { "enabled": true } }
  ],
  "transitions": [
    { "from": "idle", "to": "active", "after": 0, "hold": 1,
      "conditions": [{ "input": "temperature", "op": ">=", "value": 50 }] },
    { "from": "active", "to": "idle", "after": 5, "hold": 0, "conditions": [] }
  ]
}
```

Rules run in listed priority order, at most one transition per 100 ms evaluation.
Conditions are ANDed; operators are `==`, `!=`, `>`, `>=`, `<`, `<=`. Equality is
typed; numeric comparisons require numbers. Missing inputs never match, even
`!=`. Table strings are converted to numbers/booleans when possible; blank cells
remove a same-named input. Table values override controls, then JSON values.

`after` is minimum seconds since entering a state; `hold` is continuous seconds
with all conditions true. Both must be satisfied. Empty conditions give timer-only
rules. Maximums: 32 states, 100 rules, 16 conditions per rule, and 86,400-second
durations. Applying definitions resets the state and pauses evaluation.

Outputs are the active state's controls plus `state`, `stateIndex`, `color`,
`elapsed`, and `transitionCount`. Those five names are reserved. Leaving a state
releases controls unique to it. Connect to Signal Loom, Shared Controls,
Simulation, Audio Lab, Playground, Dashboard, or Time Machine. The history table
publishes the last 200 transitions and can be downloaded as CSV.

**Session elapsed time** advances only while running. **Source / replay time**
uses Time Machine's live playhead or a numeric column/control (default `time`).
Pausing replay freezes timed rules; rewinding resets to the initial state and
clears history. Seek jumps evaluate only sampled moments, not skipped history.
For reproducible playback, reset at the beginning and play forward. Changing
source/clock settings requires Pause; reset after switching clock domains.

**Pause** preserves current outputs. **Evaluate once** checks current inputs
without advancing a session clock. **Reset state** pauses and restores the initial
state. The graph saves current state, outputs, elapsed time, and history; pending
condition holds reset on reload. **Start** is always explicit after loading. Header
Auto-update freezes automatic evaluation when disabled. Keep connected live tools
mounted on the canvas. Live output is immediate; saved snapshots update at most
once per second and on transitions, pause, reset, and canvas export.

## Signal Loom

Load **Examples → Aurora Instrument** for a gesture-to-light-and-sound canvas,
or **Thermal Detective** for a bookmarked sensor incident with a hysteresis alarm.
Both include saved 12-second recordings and editable controls; no hardware or AI
is needed. Click **Play** in the Time Machine workspace to start replay. Aurora's
sound is optional and requires a separate **Start audio** click.

Connect **BLE Explorer / Data Table / Shared Controls → Signal Loom**, then
connect its controls output to Audio Lab, Simulation, World Builder, Shared
Controls, HTML Playground, or Dashboard. Choose a connected source and click
**Add mapping**. Each mapping selects an input and a named output parameter.

- Tables use the latest row. Text accepts a numeric scalar or a flat JSON object.
  Numeric controls and booleans are also accepted. Table cells take precedence
  over same-named controls/text values. Blank or missing inputs release their
  mapped output.
- Set `inputMin`/`inputMax` to the expected measurement range. Values are clamped
  to that range. **Invert input** reverses the normalized signal.
- **Number** scales to `outputMin`/`outputMax`; reversed output ranges are allowed.
- **Color gradient** blends two hex colors. Use an output name like `color` that
  the destination understands.
- **Threshold toggle** compares the normalized signal with `threshold`.
  `hysteresis` creates a band around the threshold: a false value turns on above
  the upper edge, and a true value turns off below the lower edge.
- Response curves use ordered normalized `[x,y]` points. **Add curve point**
  inserts a bend in the largest gap; edit its X/Y fields to shape the response.
  Endpoint X values remain 0 and 1; Y values may rise or fall.
- `smoothing` is 0–0.99: 0 responds immediately, larger values settle gradually.
  Mapping runs at 20 Hz with header **Auto-update** enabled. Disable it and click
  **Map now** for an explicit snapshot.

Mappings are saved in the graph; **Mapping JSON** supports copying and applying
complete definitions. Output names must match destination controls: for example,
map `heartRate` (60–160) to Audio Lab `frequency` (100–1000), or map a temperature
reading to World Builder `rx`. Live controls publish immediately; saved outputs
are updated at most once per second and included when saving the canvas.

## Time Machine

Connect a text/table/control source, select it, and click **New recording**.
This replaces the previous recording and bookmarks. The source selector and
sampling settings are locked while recording; **Stop** ends capture. Each frame
contains elapsed seconds, text, the full current table, and named controls.
Sampling intervals range from 100 ms to 1 s. Captures stop automatically at
2,000 frames or approximately 4 million serialized characters; large table
snapshots reach the size limit sooner.

Scrub the time slider to publish a historical frame, or click **Play** to replay
at 0.25×, 0.5×, 1×, 2×, or 4× speed. Enable **Loop replay** to repeat the capture.
Replay holds the latest frame at or before the selected time; it does not
interpolate values. **Pause**/**Stop** preserve the current output.
**Release outputs** clears published text/table/controls while retaining the
recording. Bookmarks name moments; click a bookmark to seek or its × to remove it.

**Export recording** downloads versioned JSON and publishes it as a file to
connected FileWorkspaces. **Export frame index CSV** downloads a summary with
time, text, row count, and controls. Import a recording JSON file or paste it
under **Import recording**. Recordings, bookmarks, selected frame, and exported
files persist with the graph. Active recording/playback never starts on reload.

Example: **BLE Explorer → Time Machine → Signal Loom → Audio Lab / World
Builder** records a real signal and later turns its replay into sound or motion.
Connect **Time Machine → Dashboard / Chart Studio / Document Preview** to inspect
historical tables and text without persisting every playback tick.

## ASCII Art

Connect **FileWorkspace → ASCII Art** for images or **Data Table / Math Lab →
ASCII Art** for numeric sparklines. Auto mode chooses images when available;
the input-mode selector can choose a mode explicitly.

For images, select the connected file (the first is used by default), choose
ASCII or Braille, and adjust contrast, brightness, inversion, columns, and font
size. The canvas shows the image; the adjacent preview shows character art.
Transparent pixels are composited on white for conversion.

**Publish TXT** works in both image and table modes. It publishes plain text and
a TXT file, and saves that file into outgoing FileWorkspaces. **Download TXT**
downloads the current preview. Connect **ASCII Art → Document Preview** to display
the published art. Art represents shapes; it is not a natural-language image
description.

## Ambient Mood

Connect text or a table source. Document Preview, TextEditor, and Ollama text
take priority; otherwise the first connected table supplies numeric statistics.
Text analysis uses emotional keywords and punctuation, rather than an LLM.

| Control | Value |
| --- | --- |
| `moodColor` | Hex color |
| `intensity` | Number, 0–100 |
| `tempo` | Number, 20–220 |
| `brightness` | Number, 0–100 |
| `saturation` | Number, 0–100 |
| `active` | Boolean |

Values publish live in the current page and are saved as an output snapshot.
Calm/sad keywords use lower base tempo and intensity than energetic keywords.
Use **Dashboard** to inspect values, or **HTML Playground** to read these exact
names from `event.detail.controls` on an `indigoq:input` event. Other tools react
only to matching parameter names; `tempo` does not automatically set Audio Lab's
`frequency`.

Moving a control switches to manual mode. Enable **Auto mood** to resume derived
values. **Configure controls (JSON)** accepts the same definitions as Shared
Controls. Automatic analysis preserves definitions and updates recognized names;
custom names retain their values.

## USB Debug

Requires a WebUSB-capable Chrome/Edge browser on localhost or HTTPS. Click
**Connect USB Device** and approve a device through the browser chooser.
The first device configuration is selected when none is active.

1. **Explore Interfaces** lists interfaces and alternate settings from the active
   configuration. Bulk and interrupt endpoints are supported.
2. Select an interface/alternate to claim it, then choose an IN and/or OUT endpoint.
3. **Read Once** requests 64 bytes; **Start Read** queues continuous reads.
4. **Stop Read** prevents further reads. An in-flight transfer may finish when
   data arrives; **Disconnect** closes the device.
5. Enter complete hexadecimal byte pairs, such as `DE AD BE EF`, and click **Send**.

The log keeps up to 200 timestamped entries and publishes its text to downstream
consumers. **Clear Log** clears the published output too. Graph loading does not
reconnect hardware or start reads. Removing the workspace closes its device.
On Windows, claiming an interface may require a WinUSB or libusbK driver.

## BLE Explorer

Requires Web Bluetooth in a Chrome/Edge browser on localhost or HTTPS for GATT
access. Click **Find Devices** to list nearby advertisements (experimental Chrome
scanning API) and previously authorized devices, or **Browser Chooser** to
approve a new peripheral. Without the experimental scanning APIs, **Find
Devices** automatically uses **Server Scan**, which runs `bleak` in the Python
backend against the server machine's Bluetooth adapter. **Server Scan** can also
be clicked explicitly. Connecting still uses the browser chooser because the
backend scan does not grant page access to GATT; a page cannot silently enumerate
and connect to every nearby peripheral. When the frontend and backend run on
different machines, server results reflect the backend host, not the browser
host.

1. GATT primary services and characteristics are discovered automatically.
   Battery and Device Information readable characteristics are read once.
   **Refresh Services** rediscovers them and stops existing subscriptions.
2. Expand a service and use **Subscribe** on a characteristic with notify or
   indicate support. **Subscribe All** subscribes every available notification;
   **Stop Subscriptions** stops all of them.
3. **Read** requests a readable characteristic once.
4. Numeric readings build a rolling table with `time` in seconds plus one column
   per metric. The first metric (heart rate, then temperature, then battery)
   becomes the Dashboard chart series.
5. **Clear Readings** resets metrics, log, table, and published output. **CSV ↓**
   downloads the current table.

The workspace decodes Heart Rate Measurement, Health Thermometer, Environmental
Sensing temperature/humidity/pressure, Battery Level, Body Sensor Location,
Temperature Type, System ID, PnP ID, and Device Information strings. Other
characteristics appear as hex bytes with an ASCII preview.

Values publish live within the page to connected Dashboard cards and are saved
with the graph at most once per second, so reconnect and subscription state are
not stored. Graph loading does not scan for or reconnect devices, and removing
the workspace disconnects the peripheral.

## Electronic Workshop

Add Power, MCU, LED, Resistor, Button, LCD, Ground, or Wire components. The
workspace's Examples selector includes **Blink LED** and **LCD Controller**.

- Drag parts to move them; select one to edit its label/value, rotate, or delete.
- Click two pins to connect. **Cancel wire** abandons the pending connection.
- Double-click a wire to remove it. Deleting a part removes its wires.
- **Test circuit** checks MCU/LCD power and ground connections and direct
  source-to-ground shorts, including connections through shared nets.
- **Save design ↓** publishes and downloads circuit JSON.
- **Manufacturing package ↓** publishes and downloads a text planning document
  with BOM, netlist, placement notes, and assembly guidance.
- **Ask AI** prepares a prompt to copy into Ollama; generation remains explicit.
- Drop circuit JSON, use **Apply JSON**, or import a connected text source.

The loader initializes template pins and accepts legacy `vsource` components and
numeric pin references. Unsupported types and dangling wires produce an error.
Checks are connectivity heuristics, not an electrical simulation. The planning
package is text, not fabrication-ready RS-274X Gerber or drill files.

## 3D Modeler

Add Cube, Pyramid, Spaceship, or Car meshes, or drop a JSON model. Edit mesh names
and colors, or use the JSON panel to edit vertices/faces. Names identify meshes
in World Builder. The loader accepts object-form or legacy array-form vertices.

```json
{
  "version": 1,
  "name": "Triangle model",
  "meshes": [{
    "name": "Triangle",
    "vertices": [
      { "x": -1, "y": -1, "z": 0 },
      { "x": 1, "y": -1, "z": 0 },
      { "x": 0, "y": 1, "z": 0 }
    ],
    "faces": [[0, 1, 2]],
    "color": "#3b82f6"
  }]
}
```

Faces contain at least three valid zero-based vertex indices. Limits are 100
meshes, 10,000 vertices and 20,000 faces per mesh.

The perspective viewer supports wireframe/solid mode, back-face culling, and
explicit **Spin / Stop Spin**. View controls cover translation `tx/ty/tz`, rotation
`rx/ry/rz` in degrees, and scale `sx/sy/sz`; connected controls override matching
local values. They change the preview, not exported mesh coordinates.

**Export model ↓** publishes reusable geometry JSON, downloads it, and saves it
into outgoing FileWorkspaces. Import connected model/AI text explicitly through
the JSON panel. Spin never starts on graph load.

## World Builder

Connect **3D Modeler → World Builder** and export the model. The asset list
refreshes with connected model snapshots. You can also drop model JSON files.

Use **Place mesh-name** to add instances. Edit position, rotation, and scale on
all three axes; toggle visibility or delete instances. Connected transform
controls provide scene-wide offsets/scale in the preview.

**Export world ↓** includes both instances and mesh geometry, publishes JSON,
downloads it, and saves into outgoing FileWorkspaces. A scene can therefore be
imported independently. Missing referenced models are reported before export.
Dropping world JSON replaces the local scene; dropping model JSON adds/replaces
named assets.

```json
{
  "version": 1,
  "name": "Scene",
  "meshes": [],
  "instances": [{
    "id": "triangle-1", "modelName": "Triangle",
    "tx": 0, "ty": 0, "tz": 0,
    "rx": 0, "ry": 0, "rz": 0,
    "sx": 1, "sy": 1, "sz": 1,
    "visible": true
  }]
}
```

Populate `meshes` with the model format above, or supply a connected model source.
Legacy scene files without geometry remain supported. Scene limit: 1,000 instances.

## Document Preview and connected video

Connect a FileWorkspace containing a video to **Document Preview** and choose
the file in **Document source**. Native playback controls provide play/pause,
seeking, volume, and fullscreen where supported by the browser. A download link
remains available when the browser cannot play the file or codec.

The same video player is used in FileWorkspace's file viewer and connected
Dashboard cards. Files produced by another workspace can also be selected when
that source advertises file output. Playback starts explicitly; switching files
replaces the player. Videos publish no transcript/text, so selecting a video
clears the previously published document text rather than passing stale text to
Text to Speech or Diff / Compare.

MP4, WebM, and other video MIME types are recognized. Common filename extensions
are a fallback for missing/generic MIME types; explicit `audio/webm` recordings
remain audio. Container detection does not guarantee browser codec support.

## Python Sandbox

Selecting values in the local Python editor reveals the same visual controls as
TextEditor: numeric knobs, colour wheels, boolean switches, XY pads and array
editors. Changes edit the selected literal in the code and use normal draft
persistence / Auto-update behavior. Python booleans retain `True` / `False` casing.
Math Lab offers these controls in its equations and vectors/matrices editors too;
connected read-only equations stay read-only. Controls appear after a deliberate
selection and settle after pointer selection ends.

Load **Examples → Python Sandbox** for a wired notebook with a TextEditor code
source, notes and measurement inputs, saved section output, a matplotlib figure,
and a downstream Data Table.

Write Python in the sandbox or wire **TextEditor / Ollama → Python Sandbox** and
select that text source under **Python code from**. Use `# %% Section name` markers to split
the document into separately rendered output blocks; sections share variables in
order. Press **Run**, or enable
**Auto-update** in the workspace header to re-run when code or connected inputs
change. The TextEditor auto-detects Python (or you can choose it explicitly) and
folds `# %%` sections in the gutter.

Connected inputs are available in each section:

| Variable | Contents |
| --- | --- |
| `texts` | List of `{name, text}` from connected text outputs |
| `tables` | List of `{name, columns, rows}` from connected tables |
| `files` | List of `{name, path, mimeType, size}` written into the sandbox working directory |
| `controls` | Mapping of connected control names to values |
| `get_text()`, `get_table()`, `get_records()` | Convenience accessors for the first (or indexed) input |

Each section captures stdout and stderr separately. matplotlib figures, PIL
`Image` objects, and PNG/JPEG/GIF/WebP/SVG files written to the working directory
are returned as images. Set `result` to a dict with `columns`/`rows`, a list of
dicts, a list of rows, a dict of columns, or a DataFrame-like object with
`to_dict()` to publish a table. The combined stdout publishes as text, images publish as files, and the
last table publishes to connected table consumers.

The sandbox executes in a fresh temporary directory and a separate interpreter
process. It applies CPU/time/size limits and blocks network access, subprocesses,
and writes outside the working directory. Packages include numpy, matplotlib,
and Pillow. This is a local convenience sandbox, not a hardened multi-tenant
security boundary; run only code you trust.

## Slide Show

Load **Examples → Slide Show** for the **Connected Showcase**: 13 slides with
DataTable charts, live damped curves from Math Lab, a real Python matplotlib 3D
sphere, and published Image Studio artwork. Saved PNG figures are included, so
the example works immediately. Python runs only when you press Run. Rebuild the
portable example with `uv run --directory backend python ../scripts/build-slideshow-example.py`.

Select **Slide** in TextEditor's language picker or name the document
`deck.slides.md`. Slide mode is Markdown with highlighted clickable source tags,
**+ Section**, **+ Source tag**, and a starter Example. Each `# %% Title` starts a
slide and supplies its displayed title. Without these markers, `##` headings start
slides. A line containing `---` starts a new layout region. Code fences preserve
literal markers and tags.

```markdown
# %% Revenue by region

{{source:revenue}}

---

## From DataTableWorkspace

Edit a revenue cell in the connected Data Table to update the chart.
```

Open **Slide Show**, press **Present**, and move forward/backward with the left
and right cursor keys (Space/Enter also advance, Esc exits). Each slide renders
in a 960×540 design scaled uniformly to fit the window (with letterboxing on
different aspect ratios). Navigation does not restart fullscreen. Source badges
are hidden during presentation.

Assign a template to every slide from its per-slide selector:

| Template | Layout |
|---|---|
| **Large title / description** | Centered opening slide |
| **Open canvas** | One region for free-form content |
| **Two / Three columns** | Equal side-by-side regions |
| **Two / Three rows** | Equal stacked regions |
| **Wide left / Wide right** | Asymmetric 2:1 or 1:2 columns |
| **Diagonal split** | Two regions over contrasting diagonal backgrounds |
| **Three cards** | Three independently bordered panels |
| **Quote / attribution** | Emphasized blockquotes |
| **Accent / section opener** | Large heading with an accent rule |

Templates are **purely layout** — every region uses the same content renderer.
In TextEditor's **Slide** format, **Ctrl-click directly on `{{source:name}}`** to
open that slide's source dialog. Ordinary clicks edit text; clicks beside a tag
do not navigate. **Close**, **Escape**, or **Use this content** return to the
editor with its cursor, selection, format and scroll position restored. In other
formats, tags are ordinary text and neither navigate nor offer source completion.

Type **`{{`** in Slide format to open a themed autocomplete popup listing connected
workspaces and content views (table, bar/line plot, text or published image).
Choose an option using arrows and Enter or a mouse click to insert a named tag
and save its source binding. Existing tag names are offered for reuse. Wire the
desired workspace into Slide Show first so it appears in the popup.

You can also click a tag's badge in Slide Show directly. Content appears exactly
at its tag, not appended below a slide.
Choose a directly connected workspace and view: Text / Markdown, Table, Bar chart,
Line plot, or Published image. Multiple tags can appear on one slide. Matching
names share a binding; reordering slides preserves named bindings.

- **Data Table → Slide Show**: choose table, bar chart or line plot independently of layout.
- **FileWorkspace / Image Studio → Slide Show**: select a published image by filename.
- **Math Lab → Slide Show**: choose Line plot for sampled curves, rather than equation text.
- **Python Sandbox → Slide Show**: select a captured figure or follow the first published image across new runs. Text/stdout and tables are also available.
- Missing or disconnected content shows an explanatory placeholder.

Slide titles and per-slide template choices are persisted in the workspace
`settings` (`tpl:<index>`), so a saved graph reopens the deck as you left it.
Named bindings persist as JSON in `binding:<name>` settings. Use **Slide text** to
choose the authoring workspace; other connected text outputs do not become extra
slides. Header, footer and background image (URL or connected filename) apply
globally. Markdown images such as `![Dashboard](observatory.png)` resolve against
connected published files too.

## Audio / Video Transcoder

The **Audio / Video Transcoder** (`ffmpeg`) wires a local FFmpeg process on the backend.
Pick a connected audio or video file from an upstream FileWorkspace, or drop a local
media file into the source selector, then choose an operation:

- **Extract Audio** — drop the video track and save the audio as MP3, WAV, AAC, OGG, or FLAC.
- **Convert Audio** — re-encode an audio file to another format, with optional sample rate and bitrate.
- **Convert Video** — re-encode video to MP4, WebM, or MKV (H.264 + AAC or VP9 + Vorbis).
- **Trim Clip** — cut a segment by start time and duration without re-encoding (`-c copy`).

Press **Transcode** to run FFmpeg through `POST /api/studio/ffmpeg`. The result is an
output file with a preview player and download link, saved into any connected
FileWorkspace so it can feed Audio / Signal Lab, Ollama, or a transcription workflow.

Requires the `ffmpeg` binary installed on the backend host; if it is missing the
backend returns a 503 and the workspace surfaces an error.

## Beatbox Loop Station

The **Beatbox Loop Station** (`beatbox`) is an eight-track vocal loop recorder.
Each track has its own segmented LED equalizer and **Rec**, **Loop**, **Mute**,
**Solo**, **Mix**, and **Clear** controls.

- **Sync tracks** are the default. Set **BPM** and **Loop** length (1, 2, 4, or 8
  bars) to control the metronome count-in and beat-aligned start. After the
  count-in, recording continues until you press **Stop**, so each take can be any
  length and every track loops at its own recorded duration. Trailing silence is
  trimmed. Overdub by pressing **Rec** on another track while the others keep
  playing. Press **Rec** again during the count-in to cancel, or while recording
  to stop and keep the loop.
- **Free loops** record immediately with no count-in and continue until you press
  **Stop**. They loop independently of the shared tempo.
- **×** clears the recorded loop from its track but keeps the track slot, so you
  can record again or use the track for connected controls.
- **Off** stops a track from playing while keeping its row, sample, and settings.
  Press **On** to play it again. **×** clears the recorded sample from its track but
  keeps the track slot, so you can record again or use the track for connected
  controls.
- Per-track Level (0–500%), Pan, Tone (low-pass), Reverb, and Pitch knobs are always visible below each track, plus a per-track Sync/Free switch. Pitch scales playback rate: below 100% deepens the sample, above 100% raises it. Connected controls override matching parameters: `level1…8`, `pan1…8`, `tone1…8`, `space1…8`, `pitch1…8`, `mute1…8`, `solo1…8`, and `master`.
- **Off** stops playback on a track; **On** resumes it. **×** clears the recorded sample (the track stays).
- **Export mix** renders the full mix to a single `Beatbox mix.wav`. Use the **Export length** input (default 20 s) to set the render duration in seconds. The mix saves to the workspace and publishes to connected outgoing FileWorkspaces. Recorded loops are stored as WebM/Opus files in the graph, so they survive reload and JSON export.
- **Off** stops playback on a track; **On** restarts it. The per-track Loop button is gone — Off/On toggle playback. **×** clears the recorded sample (the track stays).
- Use **headphones** while overdubbing so the microphone does not capture the
  other loops. Microphone capture requires Chrome or Edge on localhost or HTTPS.
  Positive **Advanced → Input trim** values remove latency from the start of
  sync recordings; negative values add a short lead-in.

## Chiptune Tracker

The **Chiptune Tracker** (`chiptune`) is a browser port of the
[`chiptune.py`](https://github.com/majiccode/chiptune/blob/main/chiptune.py)
four-channel tracker and synthesis engine. It renders songs to mono PCM, loops
playback through Web Audio, and publishes a live `audio` output for the FFT
Analyzer.

- **Tracker** shows the selected pattern as four channel columns. Click a cell,
  then use `A W S E D F T G Y H U J K` to enter notes, digits to choose the pen
  instrument, Space for OFF, Backspace/Delete to clear, `[`/`]` to change
  octave, and arrows or Enter to move. Add, duplicate, or delete patterns and
  edit the song order; **New song** starts a blank 32-row song. During playback
  a green playhead highlights the current row and scrolls the grid to follow it.
- **Instruments** tab creates, duplicates, and deletes voices. Each instrument
  chooses `sine`, `triangle`, `saw`, `square`, or `noise`, plus volume, tune,
  pulse width, cutoff, and per-target `volume` / `pitch` / `cutoff` / `pulse`
  ADSR envelopes. Audition renders the current voice; songs including release
  tails are capped at 120 seconds.
- **Song JSON** remains the saved format and mirrors the Python project:
  `version`, `title`, `bpm`, `rows` (16, 32, or 64), `patterns`, `order`, and
  `instruments`. Rows are sixteenth notes; an empty cell holds the previous
  note, `{"note":"off", ...}` releases it, and a new note steals the old voice
  with a short fade.
- **Compose with AI** appears when an **Ollama** workspace is wired into the
  tracker. Pick the model in Ollama, describe the song, and press **Generate
  song**. The model returns strict song JSON, which is validated before it
  replaces the current tracker; Stop cancels a slow generation. If no model is
  selected, the first installed model is used.
- **Transport** has explicit Play/Stop, Loop, sample rate (22.05/44.1 kHz), and a
  master level. Muting channels affects the next Play because playback uses a
  rendered snapshot.
- **Examples** load *Copper Comet*, *Pocket Observatory*, or *Rain on the Arcade*.
  Load **Examples → Chiptune → FFT** for a ready-wired tracker, spectrum, and
  Shared Controls master.
- **Export WAV** renders one pass and saves the file in this workspace and every
  connected outgoing FileWorkspace. The audio output is transient and is never
  written to the graph.

## FFT Analyzer

The **FFT Analyzer** (`fft`) renders a Hann-windowed FFT with a dB grid,
log/linear frequency mapping, smoothing, and peak hold. It accepts:

- A live `audio` source. Wire **Chiptune Tracker → FFT Analyzer**, select the
  source, and press Play in the tracker. The analyzer reads an in-page
  `AnalyserNode`, so audio never leaves the browser and nothing extra is saved.
- A numeric `table` (first column with at least two numbers) for a static
  spectrum.
- Numeric `text` for a static spectrum when no suitable table column exists.

Choose the FFT size (1024, 2048, or 4096), frequency scale, smoothing, and
displayed frequency range. **Publish spectrum** saves a `frequency_hz` /
`level_db` table and a short text summary for Data Table, Chart Studio, SQL, or
other downstream consumers.

## Contract & Traffic Mocker

The **Contract & Traffic Mocker** (`contract-mocker`) serves a small mock HTTP API
from the local backend so you can exercise downstream tools without a real
server. Load **Examples → Mock Payment API** for a ready-wired canvas with a mock
webhook route, an HTTP Client to send test traffic, chaos controls, and a live
traffic dashboard. No AI or hardware is needed for the template example.

Press **Go online** to register the workspace's routes; requests are then
served at:

```
http://<backend-host>:8787/mock/<workspace-id>/<path>
```

The frontend dev server also proxies `/mock/...`, so browser tools can use
`http://localhost:3000/mock/<workspace-id>/<path>`. Taking the workspace offline
returns `503` to new requests.

- **Routes** have a method (`ANY`, `GET`, `POST`, `PUT`, `PATCH`, `DELETE`,
  `HEAD`, `OPTIONS`), a path, status, content type, response body, and per-route
  delay. Paths support `:params` (`/users/:id`) and trailing `*wildcards`
  (`/files/*rest`). The first listed route that matches wins.
- **Response bodies** default to `template` mode with placeholders:
  `{{method}}`, `{{path}}`, `{{body}}`, `{{json}}`, `{{query}}`, `{{headers}}`,
  `{{uuid}}`, `{{timestamp}}`, `{{query.name}}`, `{{header.name}}`,
  `{{params.id}}`, and `{{body.field}}`. Use **static** mode to return the body
  unchanged.
- **Dynamic responses** switch to **Ollama** or **Python** mode. Wire an Ollama
  workspace to reuse its prompt, model, system prompt, and temperature, or wire a
  Python Sandbox to run its code. Python receives the parsed request as
  `request = {"method", "path", "query", "headers", "body", "params"}` and its
  stdout becomes the response body. With **Auto**, a wired Ollama source selects
  Ollama, a wired Python Sandbox selects Python, and otherwise the template is
  used.
- **Chaos controls** can be wired from Shared Controls or any control source.
  Recognized names are `latency`/`latencyMs`, `jitter`/`jitterMs`,
  `failure`/`failureRate`/`errorRate`, `drop`/`dropRate`, and
  `failureStatus`/`errorStatus`. Dropped requests return status `444` with an
  `x-indigoq-dropped: 1` header; injected failures return the configured status
  (default `500`). Mock responses add permissive CORS headers.
- **Live stream** polls the backend and shows every request with method, path,
  status, latency, query, headers, and body. Selecting a row publishes its
  request/response as text and shows a JSON inspector. JSON object bodies are also
  flattened into extra table columns for Chart Studio, Data Table, or SQL
  Explorer.
- **Replay** resends captured requests to another HTTP/HTTPS URL at 0.25×–8×
  speed, with an option to send only the selected request. Hop-by-hop headers are
  stripped. **Clear** empties the capture; up to 300 events are retained.
- Use the cURL and Fetch snippets in the route editor to copy a ready-to-paste
  request.
- The workspace publishes `text` and `table`, so it can feed Dashboard, Chart
  Studio, Data Table, SQL Explorer, Time Machine, or any text consumer. Add
  shared controls as wires for live chaos tuning while traffic is flowing.

## RotoScope

**RotoScopeWorkspace** (`rotoscope`, displayed as **RotoScope**) turns a video
window into a realtime polygon animation.

1. Load a local video with **Load local video** or wire a FileWorkspace video to
   this workspace and choose it under **Video source**.
2. Use the bottom **Clip timeline** to scrub, play/pause the source, and trim
   the window. Click or drag the track to scrub, drag the purple clip to move
   it, drag its edge handles to trim, or use **Set in** / **Set out** (shortcuts
   `I` / `O`) at the playhead. Any clip length is allowed; lower **Sample FPS**
   or **Max edge** for long videos to keep processing fast.
3. Adjust **Detection settings** when needed: **Moving / changing regions**
   (static-camera background subtraction) or **Edges / static shapes**, sample
   FPS, max analysis edge, sensitivity, polygon simplification, minimum area, and
   jitter smoothing.
4. Click **Detect objects** for a quick preview: only the current frame is
   decoded and processed with numpy/Pillow. Detected regions appear as colored
   outlines with an object list; untick objects you do not want to keep.
   The default motion mode estimates the main foreground subject against a
   color model of the background, so Detect objects can trace a person or other
   subject on a single frame without temporal data. Open **Detection settings**
   to tune subject framing (**Focus X/Y**, **Subject width/height**), **Subject
   threshold** (lower includes more pixels), and **Center bias** for different
   footage; **Reset defaults** restores the tuned center-subject values.
   Classical CV still uses contrast and motion rather than semantic labels, so
   use the overlays to confirm the subject.
5. Click **Generate rotoscope**. This samples every frame in the selected window
   with local FFmpeg, tracks the kept objects across the window, converts them
   to polygons, delta-compresses per frame (unchanged frames and changed
   vertices are encoded compactly; topology changes use keyframes), and saves
   `<name>-roto.roto`. The main stage switches to realtime playback with
   interpolation between sampled frames, play/pause, looping, and an
   editing-style scrubber.
6. Use **Source & objects**, **Overlay**, and **Rotoscope playback** to inspect
   the source video, composite the generated polygons over the synced source
   video, or watch the rotoscope alone. Overlay playback drives both the video
   and polygon animation from one timeline, including loop and scrub.
7. **Export player** creates `<name>-player.html`, a single self-contained file
   with inline JavaScript/CSS and the rotoscope data embedded. It renders the
   polygons with Canvas 2D and `requestAnimationFrame`; no third-party libraries
   or network resources are used.

Generated `.roto` and `.html` files download from the workspace's file links and
are saved into any connected outgoing FileWorkspace (`files` output). The `.roto`
format stores quantized coordinates, spatial deltas on keyframes, changed-vertex
deltas between frames, and object colors. FFmpeg (including `ffprobe`) must be
installed on the backend host. Browser playback of the source video depends on
browser codecs.

## Related documentation

- [README: workspaces and persistence](../README.md#live-controls-and-saved-outputs)
- [Installation and releases](INSTALL.md)
- [Public website maintenance](../site/README.md)
