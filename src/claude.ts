// The engine's default adapter: Claude Code headless (`claude -p`) on a Claude login.
import type { EngineRun } from "./app";

/** Reads a `claude -p --output-format stream-json` transcript into what the run found, fetched and returned. */
export function readStream(transcript: string): EngineRun {
  const run: EngineRun = { ok: false, error: "the run ended without a result", output: null, found: [], fetched: [], costUsd: null };
  for (const line of transcript.split("\n")) {
    if (!line.trim()) continue;
    const event = JSON.parse(line);
    if (event.type === "user" && event.tool_use_result && typeof event.tool_use_result === "object") {
      const result = event.tool_use_result;
      for (const entry of result.results ?? []) {
        if (typeof entry === "object") for (const link of entry.content ?? []) run.found.push(link.url);
      }
      if (typeof result.url === "string") {
        run.fetched.push({ url: result.url, ok: result.code === 200, text: result.result ?? "" });
      }
    }
    if (event.type === "result") {
      run.ok = event.subtype === "success" && !event.is_error;
      run.error = run.ok ? undefined : String(event.result ?? event.subtype);
      run.output = event.structured_output ?? null;
      run.costUsd = typeof event.total_cost_usd === "number" ? event.total_cost_usd : null;
    }
  }
  return run;
}
