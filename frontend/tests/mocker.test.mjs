import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import ts from "typescript";

function load(name) {
  const source = fs.readFileSync(new URL(`../src/lib/${name}.ts`, import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exports = {};
  new Function("exports", "require", compiled)(exports, (name) => {
    if (name.replace("./", "") === "studio") return { parseControls: () => [] };
    return load(name.replace("./", ""));
  });
  return exports;
}

const {
  defaultMockerConfig,
  parseMockerConfig,
  eventTable,
  applyControlOverrides,
  buildServerConfig,
  curlSnippet,
  fetchSnippet,
  samplePath,
  requestText,
} = load("mocker");

test("mock configuration defaults roundtrip and clamp chaos values", () => {
  const config = defaultMockerConfig();
  assert.equal(config.routes.length, 3);
  assert.equal(parseMockerConfig(JSON.stringify(config)).routes.length, 3);
  const parsed = parseMockerConfig(JSON.stringify({
    routes: [{ method: "post", path: "webhook", status: 999, body: "{}", delayMs: 99_999 }],
    latencyMs: -5,
    failureRate: 250,
    dropRate: 20,
    failureStatus: 429,
    responseMode: "template",
  }));
  assert.equal(parsed.routes[0].method, "POST");
  assert.equal(parsed.routes[0].path, "/webhook");
  assert.equal(parsed.routes[0].status, 599);
  assert.equal(parsed.routes[0].delayMs, 5000);
  assert.equal(parsed.latencyMs, 0);
  assert.equal(parsed.failureRate, 100);
  assert.equal(parsed.failureStatus, 429);
  assert.equal(parsed.responseMode, "template");
  assert.throws(() => parseMockerConfig("{"), /valid JSON/);
  assert.throws(() => parseMockerConfig("[]"), /JSON object/);
  assert.throws(() => parseMockerConfig(JSON.stringify({ routes: "nope" })), /array/);
});

test("captured requests flatten JSON fields into a queryable table", () => {
  const events = [
    {
      id: 1, at: 1, time: "2026-01-01T00:00:00.000Z", method: "POST", path: "/webhook",
      query: { source: "stripe" }, headers: { "content-type": "application/json" },
      body: '{"type":"charge.succeeded","amount":42,"meta":{"currency":"usd"}}',
      status: 201, latencyMs: 12, routeId: "route-webhook", matched: true,
      responseBody: '{"ok":true}', dropped: false,
    },
    {
      id: 2, at: 2, time: "2026-01-01T00:00:01.000Z", method: "GET", path: "/health",
      query: {}, headers: {}, body: "",
      status: 200, latencyMs: 1, routeId: "route-health", matched: true,
      responseBody: '{"status":"ok"}', dropped: false,
    },
  ];
  const table = eventTable(events);
  assert.deepEqual(table.columns.slice(0, 8), ["time", "method", "path", "status", "latencyMs", "query", "headers", "body"]);
  assert.ok(table.columns.includes("type"));
  assert.ok(table.columns.includes("amount"));
  assert.ok(table.columns.includes("meta"));
  const first = table.rows[0];
  assert.equal(first[1], "POST");
  assert.equal(first[2], "/webhook");
  assert.equal(first[3], "201");
  assert.equal(first[table.columns.indexOf("type")], "charge.succeeded");
  assert.equal(first[table.columns.indexOf("amount")], "42");
  assert.equal(first[table.columns.indexOf("meta")], '{"currency":"usd"}');
  assert.deepEqual(table.rows[1].slice(8), ["", "", ""]);
});

test("chaos controls override built-in sliders by friendly names", () => {
  const config = defaultMockerConfig();
  const result = applyControlOverrides(config, {
    latency: 900,
    failureRate: 25,
    drop_rate: 10,
    jitterMs: 50,
    failureStatus: 429,
    unrelated: true,
  });
  assert.equal(result.config.latencyMs, 900);
  assert.equal(result.config.failureRate, 25);
  assert.equal(result.config.dropRate, 10);
  assert.equal(result.config.jitterMs, 50);
  assert.equal(result.config.failureStatus, 429);
  assert.equal(result.overrides.length, 5);
  assert.equal(config.latencyMs, 0);
});

test("server payload resolves dynamic source fields and snippets stay copy-ready", () => {
  const payload = buildServerConfig(defaultMockerConfig(), {
    mode: "python",
    text: "print('{\"ok\":true}')",
    model: "",
    system: "",
    temperature: 0.4,
    pythonTimeout: 4,
  });
  assert.equal(payload.responseMode, "python");
  assert.equal(payload.dynamicText, "print('{\"ok\":true}')");
  assert.equal(payload.pythonTimeout, 4);
  assert.equal(samplePath("/users/:id/posts/*rest"), "/users/1/posts/rest");
  const curl = curlSnippet("http://127.0.0.1:8787/mock/ws-1/webhook", "POST", '{"a":1}');
  assert.match(curl, /curl -X POST/);
  assert.match(curl, /-d '\{"a":1\}'/);
  const fetch = fetchSnippet("http://127.0.0.1:8787/mock/ws-1/webhook", "POST", '{"a":1}');
  assert.match(fetch, /method\": \"POST\"/);
  const event = {
    id: 1, at: 1, time: "2026-01-01T00:00:00.000Z", method: "POST", path: "/webhook",
    query: { a: "1" }, headers: {}, body: '{"type":"charge"}', status: 201, latencyMs: 4,
    routeId: null, matched: true, responseBody: '{"ok":true}', dropped: false,
  };
  const text = JSON.parse(requestText(event));
  assert.equal(text.body.type, "charge");
  assert.equal(text.response.status, 201);
  assert.equal(text.response.body.ok, true);
});
