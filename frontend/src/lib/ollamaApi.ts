const API_BASE = (process.env.NEXT_PUBLIC_API_URL ?? "").replace(/\/$/, "");

async function check(response: Response) {
  if (!response.ok) {
    const error = await response.json().catch(() => null);
    throw new Error(typeof error?.detail === "string" ? error.detail : `Ollama request failed (${response.status})`);
  }
}

export async function fetchModels(signal?: AbortSignal): Promise<string[]> {
  const response = await fetch(`${API_BASE}/api/ollama/models`, { signal, cache: "no-store" });
  await check(response);
  const payload = await response.json();
  return payload.models.map((model: { name: string }) => model.name);
}

export async function generateText(
  body: { model: string; prompt: string; system: string; temperature: number; jsonOutput: boolean; images?: string[]; think?: boolean },
  signal: AbortSignal,
  onChunk: (text: string) => void,
  onProgress?: (phase: "thinking" | "answer") => void,
) {
  const stalled = new AbortController();
  let watchdog = setTimeout(() => stalled.abort(), 180_000);
  const combined = AbortSignal.any([signal, stalled.signal]);
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  try {
    const response = await fetch(`${API_BASE}/api/ollama/generate`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: combined,
    });
    await check(response);
    if (!response.body) throw new Error("Streaming is unavailable");
    reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "", output = "", done = false;
    const consume = (line: string) => {
      if (!line.trim()) return;
      const event = JSON.parse(line);
      if (event.error) throw new Error(event.error);
      if (event.thinking) onProgress?.("thinking");
      if (event.response) { output += event.response; onProgress?.("answer"); onChunk(output); }
      if (event.done) done = true;
    };
    while (true) {
      const { value, done: ended } = await reader.read();
      clearTimeout(watchdog); watchdog = setTimeout(() => stalled.abort(), 90_000);
      buffer += decoder.decode(value, { stream: !ended });
      const lines = buffer.split("\n"); buffer = lines.pop() ?? "";
      lines.forEach(consume);
      if (ended || done) { consume(buffer); break; }
    }
    if (!done) throw new Error("Ollama stream ended before generation completed");
    if (!output.trim()) throw new Error("The model finished without an answer. It may have used its generation budget on thinking. Try again or choose another model.");
    return output;
  } catch (error) {
    if (stalled.signal.aborted && !signal.aborted) throw new Error("Ollama stopped responding. The first request allows 3 minutes to load; streaming allows 90 seconds between updates. Try a smaller model or check Ollama.");
    throw error;
  } finally { clearTimeout(watchdog); if (reader) { await reader.cancel().catch(() => {}); reader.releaseLock(); } }
}
