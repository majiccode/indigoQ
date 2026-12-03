import { test, expect, type Locator } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

async function selectValue(editor: Locator, text: string) {
  await editor.evaluate((element: HTMLTextAreaElement, value) => {
    const from = element.value.indexOf(value);
    if (from < 0) throw new Error(`Missing value ${value}`);
    element.focus();
    element.setSelectionRange(from, from + value.length);
    element.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true, key: "Shift" }));
  }, text);
}

test("Python and Math Lab use the same selected-value controls and persist changes", async ({ page, request }) => {
  const { graph } = JSON.parse(fs.readFileSync(path.resolve("public/examples/slide-show.json"), "utf8"));
  const python = graph.workspaces.find((w: { id: string }) => w.id === "slides-sandbox");
  python.tool.text = 'amplitude = 0.14\ncolor = "#c8a4ff"\nenabled = True\nposition = [0.2, 0.8]';
  expect((await request.post("/api/graph/import", { data: graph })).ok()).toBeTruthy();
  await page.goto("/workspace/?id=slides-sandbox");
  const editor = page.getByRole("textbox", { name: "Python code", exact: true });
  await expect(page.locator(".textarea-instruments")).toHaveCount(0);
  await selectValue(editor, "0.14");
  await page.getByRole("spinbutton", { name: "amplitude value", exact: true }).fill("0.25");
  await expect(editor).toHaveValue(/amplitude = 0.25/);
  await selectValue(editor, "True");
  await page.getByRole("switch", { name: "Toggle enabled" }).click();
  await expect(editor).toHaveValue(/enabled = False/);
  await selectValue(editor, "#c8a4ff");
  await expect(page.getByRole("slider", { name: "color Hue", exact: true })).toBeVisible();
  await selectValue(editor, "[0.2, 0.8]");
  await page.getByRole("spinbutton", { name: "position X", exact: true }).fill("0.4");
  await expect(editor).toHaveValue(/position = \[0.4, 0.8\]/);
  await expect.poll(async () => (await (await request.get("/api/graph")).json()).workspaces.find((w: { id: string }) => w.id === "slides-sandbox").tool.text).toContain("enabled = False");
  await page.goto("/workspace/?id=slides-math");
  const equations = page.getByRole("textbox", { name: "Math expressions", exact: true });
  await selectValue(equations, "0.12");
  await page.getByRole("region", { name: "damping visual editor", exact: true }).getByRole("spinbutton", { name: "damping value", exact: true }).fill("0.3");
  await expect(equations).toHaveValue(/damping = 0.3/);
  await expect(page.getByRole("img", { name: "Interactive equation plot" })).toBeVisible();
  await expect.poll(async () => (await (await request.get("/api/graph")).json()).workspaces.find((w: { id: string }) => w.id === "slides-math").tool.expressions).toContain("damping = 0.3");
  await page.reload();
  await expect(equations).toHaveValue(/damping = 0.3/);
  await equations.focus();
  await page.keyboard.press("ControlOrMeta+Home");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.down("Shift");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.up("Shift");
  await expect(page.locator(".textarea-instruments")).toHaveCount(0);
  await page.getByText("Vectors & matrices", { exact: true }).click();
  const vectors = page.getByRole("textbox", { name: "Vectors and matrices", exact: true });
  await selectValue(vectors, "[2, 1]");
  await page.getByRole("region", { name: "v visual editor", exact: true }).getByRole("spinbutton", { name: "v X", exact: true }).fill("3");
  await expect(vectors).toHaveValue(/v = \[3, 1\]/);
});
