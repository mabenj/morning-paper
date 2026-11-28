// The engine's default adapter: Claude Code headless (`claude -p`) on a Claude plan login.
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Engine, EngineRun } from "./app";
import type { StartLogin } from "./login";

/** Web search and web fetch are the only tools; everything else Claude Code could load is switched off. */
const FLAGS = [
  "--model", "claude-opus-5-5", "--effort", "high",
  "--tools", "WebSearch,WebFetch", "--allowedTools", "WebSearch,WebFetch",
  "--permission-mode", "dontAsk", "--permission-prompts", "none",
  "--strict-mcp-config", "--mcp-config", '{"mcpServers":{}}',
  "--disable-slash-commands", "--safe-mode", "--no-session-persistence",
  "--output-format", "stream-json", "--verbose",
];

/** A run not finished by then is killed. */
const RUN_MS = 20 * 60 * 1000;

export type ClaudeOptions = {
  /** A file holding a `claude setup-token` token. Without one, the run uses the machine's own Claude login. */
  tokenFile?: string;
};

export function claudeCode({ tokenFile }: ClaudeOptions = {}): Engine {
  return {
    async run({ prompt, schema }) {
      const env = { ...process.env };
      if (tokenFile && existsSync(tokenFile)) env.CLAUDE_CODE_OAUTH_TOKEN = readFileSync(tokenFile, "utf8").trim();
      // An empty working directory, so no project files or settings are picked up.
      const cwd = mkdtempSync(join(tmpdir(), "morning-paper-"));
      try {
        const proc = Bun.spawn(["claude", "-p", prompt, ...FLAGS, "--json-schema", JSON.stringify(schema)], {
          cwd, env, stdin: "ignore", stdout: "pipe", stderr: "pipe",
        });
        const timer = setTimeout(() => proc.kill(), RUN_MS);
        const [out, err, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
        clearTimeout(timer);
        const run = readStream(out);
        if (!run.ok && code !== 0) run.error = `${run.error} (claude exited with ${code}${err.trim() ? `: ${err.trim().slice(-500)}` : ""})`;
        return run;
      } catch (error) {
        return { ...readStream(""), error: `couldn't run claude: ${error}` };
      } finally {
        rmSync(cwd, { recursive: true, force: true });
      }
    },
  };
}

/** Reads a `claude -p --output-format stream-json` transcript into what the run found, fetched and returned. */
export function readStream(transcript: string): EngineRun {
  const run: EngineRun = {
    ok: false, error: "the run ended without a result", output: null, found: [], fetched: [], costUsd: null, allowance: null,
    loginRejected: false,
  };
  for (const line of transcript.split("\n")) {
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      continue;
    }
    if (!event || typeof event !== "object") continue;
    // Tool results: search results list their links, fetches name their page and its HTTP status.
    if (event.type === "user" && event.tool_use_result && typeof event.tool_use_result === "object") {
      const result = event.tool_use_result;
      for (const entry of result.results ?? []) {
        if (entry && typeof entry === "object") for (const link of entry.content ?? []) run.found.push(link.url);
      }
      if (typeof result.url === "string") {
        run.fetched.push({ url: result.url, ok: result.code === 200, text: result.result ?? "" });
      }
    }
    const windows = event.type === "rate_limit_event" ? event.rate_limit_info?.unifiedWindows : null;
    if (windows?.five_hour && windows?.seven_day) {
      const now = { fiveHour: windows.five_hour.utilization, week: windows.seven_day.utilization };
      run.allowance = { from: run.allowance?.from ?? now, to: now };
    }
    // A missing, invalid or expired login: Claude Code marks its answer, and a rejected token also comes back as a 401.
    if (event.type === "assistant" && event.error === "authentication_failed") run.loginRejected = true;
    if (event.type === "result") {
      if (event.api_error_status === 401) run.loginRejected = true;
      run.ok = event.subtype === "success" && !event.is_error;
      run.error = run.ok ? undefined : String(event.result ?? event.subtype);
      run.output = event.structured_output ?? null;
      run.costUsd = typeof event.total_cost_usd === "number" ? event.total_cost_usd : null;
    }
  }
  return run;
}

/**
 * `claude setup-token` in a pseudo-terminal from Bun's own spawn, since it won't run without one. The terminal is
 * wide so the link and the token come out on one line each.
 */
export const setupToken: StartLogin = (onOutput) => {
  const decoder = new TextDecoder();
  const proc = Bun.spawn(["claude", "setup-token"], {
    terminal: { cols: 500, rows: 50, data: (_, bytes) => onOutput(decoder.decode(bytes, { stream: true })) },
  });
  return {
    write: (text) => proc.terminal!.write(text),
    kill: () => {
      proc.kill();
      proc.terminal?.close();
    },
    exited: proc.exited,
  };
};
