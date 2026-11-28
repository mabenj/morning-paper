// The real wiring: `bun src/main.ts serve | make-paper | dry-run | revise-profile`. Paths come from the environment.
import { Database } from "bun:sqlite";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { createApp, type Feeds } from "./app";
import { claudeCode } from "./claude";

const env = process.env;
const dbPath = env.MORNING_PAPER_DB ?? "data/morning-paper.sqlite";
const seedPath = env.MORNING_PAPER_SEED ?? "data/seed-profile.txt";
const tokenFile = env.MORNING_PAPER_TOKEN_FILE ?? "data/claude-token";
const port = Number(env.PORT ?? 8080);

/** The weather's place: MORNING_PAPER_LATLON as "lat,lon", named by MORNING_PAPER_PLACE. */
function place(): Feeds["place"] {
  const [lat, lon] = (env.MORNING_PAPER_LATLON ?? "").split(",").map((part) => Number(part.trim()));
  if (lat === undefined || lon === undefined || !Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  return { name: env.MORNING_PAPER_PLACE?.trim() ?? "", lat, lon };
}

/** The feeds' HTTP: every source asks for an identifying User-Agent. */
const feeds: Feeds = {
  place: place(),
  get: (url) => fetch(url, { headers: { "user-agent": "morning-paper/0.1" }, signal: AbortSignal.timeout(30_000) }),
};

const command = process.argv[2];
if (command !== "serve" && command !== "make-paper" && command !== "dry-run" && command !== "revise-profile") {
  console.error("Usage: bun src/main.ts serve | make-paper | dry-run | revise-profile");
  process.exit(2);
}

function open() {
  if (command === "dry-run") {
    // A dry-run works on an in-memory copy, so it saves nothing, not even the seed profile.
    if (!existsSync(dbPath)) return new Database(":memory:");
    const real = new Database(dbPath, { readonly: true });
    const copy = Database.deserialize(real.serialize());
    real.close();
    return copy;
  }
  mkdirSync(dirname(dbPath), { recursive: true });
  const db = new Database(dbPath, { create: true });
  db.run("PRAGMA busy_timeout = 5000");
  return db;
}

const app = createApp({
  db: open(),
  engine: claudeCode({ tokenFile }),
  feeds,
  now: () => new Date(),
  seedProfile: existsSync(seedPath) ? readFileSync(seedPath, "utf8") : null,
  print: (line) => console.log(line),
  owner: env.MORNING_PAPER_OWNER || null,
});

if (command === "serve") {
  const server = Bun.serve({ port, hostname: env.HOST ?? "0.0.0.0", fetch: app.fetch });
  console.log(`Morning paper on http://${server.hostname}:${server.port}`);
} else {
  process.exit(await app.job(command));
}
