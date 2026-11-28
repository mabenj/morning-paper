import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Runs `bun src/main.ts check-login` with `env` added, against an empty data folder: no Claude, no network. */
function checkLogin(env: Record<string, string>) {
  const data = mkdtempSync(join(tmpdir(), "morning-paper-main-"));
  try {
    const run = Bun.spawnSync(["bun", "src/main.ts", "check-login"], {
      cwd: new URL("..", import.meta.url).pathname,
      env: { ...process.env, MORNING_PAPER_DB: join(data, "db.sqlite"), MORNING_PAPER_TOKEN_FILE: join(data, "claude-token"), ...env },
    });
    return { code: run.exitCode, output: `${run.stdout}${run.stderr}` };
  } finally {
    rmSync(data, { recursive: true, force: true });
  }
}

test("a weather place that isn't two numbers is ignored with a warning, not read as 0,0", () => {
  for (const latlon of [",", "60.17,", "60.17", "north,east"]) {
    const { code, output } = checkLogin({ MORNING_PAPER_LATLON: latlon });
    expect(code).toBe(3);
    expect(output).toContain(`MORNING_PAPER_LATLON "${latlon}" isn't "lat,lon"`);
  }
});

test("a weather place given as two numbers, or none at all, starts without a warning", () => {
  for (const latlon of [" 60.17 , 24.94 ", ""]) {
    expect(checkLogin({ MORNING_PAPER_LATLON: latlon }).output).not.toContain("MORNING_PAPER_LATLON");
  }
});
