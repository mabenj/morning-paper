// PROTOTYPE, throwaway: serves the paper designs in widgets.prototype.ts over a scratch copy of the database.
// `bun run prototype`, then open http://localhost:3099/?variant=a. Add &reader=1 to see it as a non-owner.
// Every other route and every post goes to the real app, on the scratch database, as the owner.
import { Database } from "bun:sqlite";
import { createApp, type Engine } from "./app";
import type { StartLogin } from "./login";
import { createStore } from "./store";
import { readLive, renderVariant, type Live } from "./widgets.prototype";

const OWNER = "prototype-owner";
const db = new Database("data/PROTOTYPE-wipe-me.sqlite");
const store = createStore(db, () => new Date());
const app = createApp({
  db, now: () => new Date(), seedProfile: null, print: console.log, owner: OWNER, baseUrl: null, tokenFile: "data/PROTOTYPE-no-token",
  engine: { run: async () => ({ ok: false, error: "prototype" }) } as unknown as Engine,
  feeds: { place: null, get: () => Promise.reject(new Error("prototype")) },
  login: (() => { throw new Error("prototype"); }) as unknown as StartLogin,
});

const live = new Map<string, Promise<Live>>();

const server = Bun.serve({
  port: 3099,
  hostname: "127.0.0.1", // local only: it acts as the owner without a Sign-in
  async fetch(request) {
    const url = new URL(request.url);
    const asReader = url.searchParams.has("reader");
    const headers = new Headers(request.headers);
    if (!asReader) headers.set("remote-user", OWNER);
    const date = url.pathname === "/" ? store.paperDates()[0] : url.pathname.match(/^\/archive\/(\d{4}-\d{2}-\d{2})$/)?.[1];
    const paper = request.method === "GET" && date ? store.paperOn(date) : null;
    if (!paper) return app.fetch(new Request(request, { headers }));
    const owner = asReader ? null : { votes: store.votes(paper.id), notes: store.notesOn(paper.id), thisWeek: null };
    if (!live.has(paper.date)) live.set(paper.date, readLive(paper.date));
    const html = renderVariant(url.searchParams.get("variant") ?? "b1", paper, owner, await live.get(paper.date)!, url.searchParams.has("demo"));
    return new Response(html, { headers: { "content-type": "text/html; charset=utf-8" } });
  },
});
console.log(`PROTOTYPE paper designs on http://localhost:${server.port}/?variant=b1 (b2, b3, b, now)`);
