# Three first workflows

Open **Graph files → Examples**. The three workflows below focus on one task each.
First launch opens an empty canvas; draw a workspace or load an example to begin.
The dismissible first-run hint opens a starter dialog with
**Save current graph first** before replacing the canvas.
Save your existing graph before loading an example. Open a workspace fullscreen
with its magnifying glass to work comfortably.

## 1. PDF Read-aloud

Includes a small PDF, selected Document Preview, and connected Text to Speech.
Wait for extraction, choose a voice, and press **Speak it all**. Try **Pause**,
**Resume**, and **Stop**. Then add your own PDF to PDF Files and select it in
Document Preview.

Long documents are read in short sequential chunks. Voice/rate settings apply
to the next chunk. Follow reads appended text; replacing a document establishes
a new baseline. Loading a graph never starts Follow or speech automatically.
Switching sources and removing the speech workspace stops its playback.
Browser speech synthesis is shared within a page, so use one speech player at a
time. Voices depend on your browser/system; scanned PDFs require OCR.

## 2. Chart Studio

Open Weekly Sales Chart. Edit a value in Weekly Sales, wait for the saved update,
and confirm the chart changes. Choose line, bar, scatter, or histogram. Brush
points and publish selected rows, then import them into Selected Rows. Export PNG
downloads an image and saves it in Chart Exports.

To use your CSV, choose **Open file** in Weekly Sales. Select X/Y and optional
series in the chart. Empty/non-numeric values are omitted; logarithmic axes
require positive values. Invalid imports preserve the current table.

## 3. Notes to Structured Data

The starter contains notes, a sample completed Ollama response, a Transform, and
an empty Data Table. Inspect the response, run **Validate JSON**, then select
**Validate JSON — table** in Records' **Import connected input**. Edit or export
the resulting rows.

To generate new records, start Ollama, install a model (e.g. `ollama pull
llama3.2`), select it in Extract Records, edit Source Notes, and press **Run**.
Repeat validation and import. Generation and table imports are explicit.
Invalid JSON reports an error without replacing the table. Check the records
against the source notes: valid JSON is not a guarantee of factual accuracy.

## Practical workflows

The Examples menu also includes these task-focused canvases:

| Example | Try it | Requirements for new results |
| --- | --- | --- |
| **Aurora Instrument** | Play a saved gesture performance to shape a luminous flower and optional synth. Record your own breath/energy slider movements, then change Signal Loom curves and smoothing. | No hardware or AI. Click **Start audio** explicitly for sound. |
| **Thermal Detective** | Replay a synthetic fan-failure incident. Jump between bookmarks, inspect growing historical tables, and compare alarm behavior with and without hysteresis. Record a new experiment with sliders. | No hardware or AI. |
| **CSV Cleanup & Report** | Inspect a messy CSV, run cleaning SQL, total paid sales, and export a chart or print the dashboard. The sample totals USD 360 across four valid orders. | Backend SQL; no AI. |
| **Compare Document Revisions** | Compare two included Markdown agreements. Spot fee, payment-period, support-hours, and data-export changes. Select your own files in the two previews. | No AI; PDFs/Word use document extraction. |
| **Meeting Action Items** | Review three saved tasks with owners/deadlines, or transcribe a recording and extract new tasks. Import results into the editable review table. | FFmpeg + faster-whisper for transcription; Ollama for new task extraction. |
| **Receipt Expense Report** | Inspect a fictional receipt PNG, its saved OCR text, and a reviewed USD 12.50 expense. Group totals by category and currency. | Tesseract for OCR; Ollama for new expense extraction. |
| **Sensor Readings & Analysis** | Plot saved temperature samples and run Python statistics to find the spike. Import real BLE readings when ready. | Backend Python; Chrome/Edge on localhost/HTTPS and a BLE device for browser collection. |
| **API Response Report** | Extract products from a saved nested response, aggregate stock value, and export a report. Click Send to fetch a public demo API. | Backend SQL; internet for new API responses; no AI. |
| **OCR Studio** | Run PDF OCR on an included receipt, then inspect text and word positions. | Tesseract + Poppler for PDF OCR. |
| **Media Transcoder** | Add audio/video, choose conversion/trim/transcription, and collect output files. | FFmpeg; faster-whisper for transcription. |

Each graph includes a **Start here** instruction workspace. Sample inputs and
results are fictional. Saved AI outputs are explorable without installing a
model; generating replacements requires selecting a locally installed Ollama
model. Transcription may download Whisper weights on first use.

Run, Import, and Publish steps are explicit in these workflows. Editable review
tables preserve changes until you import again. Dashboard notes describe the
bundled sample; result tables and charts reflect the current published data.

## First-user feedback session

Ask three to five people who have not used the app to try **one** of these tasks.
Give them the download and task, then watch without directing their clicks.
Do not claim these sessions have happened until they have.

Record:

| Observation | Notes |
| --- | --- |
| Operating system / browser | |
| Task chosen | |
| Could they install and find the example? | |
| Time to the first useful result | |
| Where did they hesitate or get stuck? | |
| Did Save JSON / reload preserve their work? | |
| Did errors explain what to do next? | |
| Would they use it again, and for what? | |

For PDF speech, confirm playback starts only on a click and Stop works. For
charts, confirm an edit changes the chart and export produces a usable image.
For structured data, confirm the result matches the notes and a malformed JSON
response leaves existing records intact.

Use findings to prioritize fixes before adding more workspace types. Report
reproducible issues at https://github.com/majiccode/indigoQ/issues.

## Reading dataflow status

- **Live inputs:** incoming saved source changes are available to this tool.
  Model runs, speech playback, and explicit imports still require their buttons.
- **Input snapshot:** Auto-update is off; the tool is reading a captured input.
- **New input available:** a connected source changed since that capture. Use
  **Refresh inputs**, then Run or Import to update the result.
- **Published output:** the workspace has a saved result for consumers.

Transform reports when input/operation settings differ from its last successful
run. A failed run retains the previous output. Data Table reports the source of
manual imports during the current session and tells you when that source changes.
With Auto-update enabled, incoming updates can replace table edits.

## Repeatable browser checks

From `frontend/`, after installing dependencies:

```sh
pnpm exec playwright install chromium
INDIGOQ_STATIC_EXPORT=1 NEXT_PUBLIC_API_URL="" pnpm run build
pnpm run test:browser
```

Install backend development dependencies with `uv sync --directory backend`
from the repository root first. Tests launch the exported app on port 8897 with
a temporary graph directory; they do not use the normal saved graph. Chromium
checks starter discovery, sample PDF extraction, speech controls with a mock,
structured record imports/error preservation, table edits, and PNG export.

Speech mocks check behavior, not audible quality. Use the feedback sessions above
to listen on real browsers and test additional operating systems.
