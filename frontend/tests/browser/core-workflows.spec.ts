import { test, expect, type APIRequestContext } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

async function loadExample(request: APIRequestContext, name: string) {
  const graph = JSON.parse(fs.readFileSync(path.resolve("public/examples", `${name}.json`), "utf8")).graph;
  const response = await request.post("/api/graph/import", { data: graph });
  expect(response.ok()).toBeTruthy();
}

test("first load keeps a fresh canvas empty across reloads", async ({ page, request }) => {
  const response = await request.post("/api/graph/import", { data: { workspaces: [], wires: [] } });
  expect(response.ok()).toBeTruthy();
  await page.goto("/");
  await expect(page.getByText(/0 workspaces.*0 wires/)).toBeVisible();
  await expect(page.locator(".canvas-empty-card")).toContainText("Create your first workspace");
  await expect(page.locator("[data-workspace-id]")).toHaveCount(0);
  await page.reload();
  await expect(page.getByText(/0 workspaces.*0 wires/)).toBeVisible();
  expect((await (await request.get("/api/graph")).json()).workspaces).toEqual([]);
});

test("signal examples render their stages and replay bookmarked historical data", async ({ page, request }) => {
  await loadExample(request, "aurora-instrument");
  await page.goto("/workspace/?id=aurora-stage");
  const aurora = page.frameLocator('iframe[title="Sandboxed application preview"]');
  await expect(aurora.locator("#readout")).toHaveText("135 Hz · light 37%");
  await page.goto("/workspace/?id=aurora-tape");
  await expect(page.getByRole("button", { name: "Play", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Bloom · 6.00s", exact: true }).click();
  await expect(page.getByText("Bloom — full expression", { exact: true })).toBeVisible();
  await expect.poll(async () => {
    const graph = await (await request.get("/api/graph")).json();
    return graph.workspaces.find((w: { id: string }) => w.id === "aurora-tape").tool.settings.time;
  }).toBe(6);
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await expect(page.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Stop", exact: true }).click();

  await loadExample(request, "thermal-detective");
  await page.goto("/workspace/?id=thermal-stage");
  const chamber = page.frameLocator('iframe[title="Sandboxed application preview"]');
  await expect(chamber.locator("#temp")).toHaveText("25.0°C");
  await expect(chamber.locator("#alarm")).toHaveText("NORMAL");
  await page.goto("/workspace/?id=thermal-tape");
  await page.getByRole("button", { name: "Recovery · 10.00s", exact: true }).click();
  await expect(page.getByText("Recovery — below 58°C, alarm clears.", { exact: true })).toBeVisible();
  await expect.poll(async () => {
    const graph = await (await request.get("/api/graph")).json();
    return graph.workspaces.find((w: { id: string }) => w.id === "thermal-tape").tool.table.rows.at(-1);
  }).toEqual(["10", "55"]);
  await page.goto("/workspace/?id=thermal-stage");
  await expect(chamber.locator("#temp")).toHaveText("55.0°C");
  await expect(chamber.locator("#note")).toContainText("Recovery");
  await expect(page.locator(".tool-error")).toHaveCount(0);
});

test("thermal canvas maps replayed tables into a live hysteresis alarm", async ({ page, request }) => {
  await loadExample(request, "thermal-detective");
  await page.goto("/");
  const chamber = page.frameLocator('iframe[title="Sandboxed application preview"]');
  await expect(chamber.locator("#alarm")).toHaveText("NORMAL");
  await page.getByRole("button", { name: "Alarm latched · 6.00s", exact: true }).click();
  await expect(chamber.locator("#temp")).toHaveText("63.0°C");
  await expect(chamber.locator("#alarm")).toHaveText("OVERHEAT / LATCHED");
  await page.getByRole("button", { name: "Cooling band · 9.00s", exact: true }).click();
  await expect(chamber.locator("#temp")).toHaveText("59.0°C");
  await expect(chamber.locator("#alarm")).toHaveText("OVERHEAT / LATCHED");
  await page.getByRole("button", { name: "Recovery · 10.00s", exact: true }).click();
  await expect(chamber.locator("#alarm")).toHaveText("NORMAL");
});

test("starter entry is visible and dismissing the hint persists", async ({ page, request }) => {
  await loadExample(request, "chart-studio");
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Start here", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Choose a starter", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Make your first connection" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Load PDF Read-aloud" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Load Chart Studio" })).toBeVisible();
  await page.getByRole("button", { name: "Close starter workflows" }).click();
  await page.getByRole("button", { name: "Dismiss getting started" }).click();
  await page.reload();
  await expect(page.getByRole("button", { name: "Start here", exact: true })).toHaveCount(0);
  await expect(page.getByRole("complementary", { name: "Getting started" })).toHaveCount(0);
});

test("practical examples are discoverable and saved chart, diff, receipt, and task data render", async ({ page, request }) => {
  await loadExample(request, "csv-cleanup-report");
  await page.goto("/");
  await page.getByRole("button", { name: "Graph files", exact: true }).click();
  await page.getByRole("button", { name: "Examples", exact: false }).click();
  for (const name of ["Aurora Instrument", "Thermal Detective", "CSV Cleanup & Report", "Compare Document Revisions", "Meeting Action Items", "Receipt Expense Report", "Sensor Readings & Analysis", "API Response Report", "OCR Studio", "Media Transcoder"]) {
    await expect(page.getByRole("button").filter({ has: page.getByText(name, { exact: true }) })).toBeVisible();
  }
  await page.goto("/workspace/?id=csv-chart");
  await expect(page.getByLabel("Chart source")).toHaveValue("csv-totals");
  await expect(page.locator(".tool-error")).toHaveCount(0);

  await loadExample(request, "document-revisions");
  await page.goto("/workspace/?id=revision-diff");
  await expect(page.getByLabel("left comparison text")).toContainText("Monthly fee: USD 1200.");
  await expect(page.getByLabel("right comparison text")).toContainText("Monthly fee: USD 1350.");

  await loadExample(request, "meeting-action-items");
  await page.goto("/workspace/?id=meeting-actions");
  await expect(page.getByLabel("Row 1, owner", { exact: true })).toHaveValue("Maya");
  await expect(page.getByLabel("Row 3, deadline", { exact: true })).toHaveValue("2026-11-27");

  await loadExample(request, "receipt-expense-report");
  await page.goto("/workspace/?id=receipt-dashboard");
  const receipt = page.getByRole("img", { name: "cafe-receipt.png" });
  await expect(receipt).toBeVisible();
  expect(await receipt.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(600);

  await loadExample(request, "sensor-analysis");
  await page.goto("/workspace/?id=sensor-analysis");
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await expect(page.getByText(/mean 22.000/)).toBeVisible();
  await expect(page.locator(".tool-error")).toHaveCount(0);

  await loadExample(request, "api-response-report");
  await page.goto("/workspace/?id=api-transform");
  await page.getByRole("button", { name: "Run transform", exact: true }).click();
  await expect(page.getByText(/Ready: 3 rows/)).toBeVisible();
});

test("PDF extracts text; speech starts explicitly and supports pause, resume, stop", async ({ page, request }) => {
  await loadExample(request, "pdf-read-aloud");
  await page.addInitScript(() => {
    const browser = window as unknown as { __spoken: string[]; __canceled: number };
    browser.__spoken = []; browser.__canceled = 0;
    class Utterance { text: string; constructor(text: string) { this.text = text; } }
    const synth = Object.assign(new EventTarget(), {
      getVoices: () => [{ name: "Test voice", voiceURI: "test", lang: "en-US" }],
      speak: (u: Utterance) => browser.__spoken.push(u.text),
      cancel: () => browser.__canceled++, pause: () => {}, resume: () => {},
    });
    Object.defineProperty(window, "speechSynthesis", { value: synth });
    Object.defineProperty(window, "SpeechSynthesisUtterance", { value: Utterance });
  });
  await page.goto("/workspace/?id=pdf-preview");
  await expect(page.getByText("Page 1 of 1", { exact: true })).toBeVisible();
  await expect.poll(async () => {
    const graph = await (await request.get("/api/graph")).json();
    return graph.workspaces.find((w: { id: string }) => w.id === "pdf-preview").tool.output;
  }).toContain("Welcome to indigoQ");
  await page.goto("/workspace/?id=pdf-speech");
  await expect(page.getByText(/characters ready from Document Preview/)).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { __spoken: string[] }).__spoken)).toEqual([]);
  await page.getByRole("button", { name: "Speak it all", exact: true }).click();
  expect((await page.evaluate(() => (window as unknown as { __spoken: string[] }).__spoken)).join(" ")).toContain("Welcome to indigoQ");
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  await page.getByRole("button", { name: "Resume", exact: true }).click();
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await expect(page.getByRole("button", { name: "Speak it all", exact: true })).toBeEnabled();
  await page.reload();
  expect(await page.evaluate(() => (window as unknown as { __spoken: string[] }).__spoken)).toEqual([]);
});

test("structured records validate, import, and survive invalid replacement input", async ({ page, request }) => {
  await loadExample(request, "structured-data");
  await page.goto("/workspace/?id=records-transform");
  await page.getByRole("button", { name: "Run transform" }).click();
  await expect(page.getByText(/Ready: 3 rows/)).toBeVisible();
  await expect.poll(async () => (await (await request.get("/api/graph")).json()).workspaces.find((w: { id: string }) => w.id === "records-transform").tool.table?.rows.length).toBe(3);
  await page.goto("/workspace/?id=records-table");
  await page.getByLabel("Import connected input").selectOption("table|records-transform");
  await expect(page.getByLabel("Row 1, item", { exact: true })).toHaveValue("Notebook");
  await page.getByLabel("Row 1, item", { exact: true }).fill("My notebook");
  await expect.poll(async () => (await (await request.get("/api/graph")).json()).workspaces.find((w: { id: string }) => w.id === "records-table").tool.rows?.[0]?.[0]).toBe("My notebook");
  const graph = await (await request.get("/api/graph")).json();
  const model = graph.workspaces.find((w: { id: string }) => w.id === "records-ai");
  await request.put("/api/workspaces/records-ai/tool", { data: { ...model.tool, output: "invalid JSON" } });
  await page.goto("/workspace/?id=records-transform");
  await page.getByRole("button", { name: "Run transform" }).click();
  await expect(page.locator(".tool-error")).toBeVisible();
  await page.goto("/workspace/?id=records-table");
  await expect(page.getByLabel("Row 1, item", { exact: true })).toHaveValue("My notebook");
});

test("table edits update charts and export a usable PNG", async ({ page, request }) => {
  await loadExample(request, "chart-studio");
  await page.goto("/workspace/?id=chart-data");
  await page.getByLabel("Row 1, sales", { exact: true }).fill("42");
  await expect.poll(async () => (await (await request.get("/api/graph")).json()).workspaces.find((w: { id: string }) => w.id === "chart-data").tool.rows[0][1]).toBe("42");
  await page.goto("/workspace/?id=chart-view");
  await expect(page.locator("circle title").filter({ hasText: /42/ }).first()).toHaveCount(1);
  const pending = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export PNG", exact: true }).click();
  const download = await pending;
  expect(download.suggestedFilename()).toBe("chart.png");
  const file = await download.path();
  expect(fs.readFileSync(file!).subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
});
