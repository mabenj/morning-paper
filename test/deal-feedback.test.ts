import { afterAll, beforeAll, expect, test } from "bun:test";
import { build, fakeEngine, OWNER, PARTNER, page, paths, plain, post, recordedRun } from "./helpers";

// The deal forums' times are read in Finnish time, as in the deals tests.
const zone = process.env.TZ;
beforeAll(() => void (process.env.TZ = "Europe/Helsinki"));
afterAll(() => void (zone === undefined ? delete process.env.TZ : (process.env.TZ = zone)));

/** 10:35 in Helsinki on Tuesday 1.12.2026, just after the forums were recorded. */
const DEALS_DAY = new Date("2026-12-01T08:35:00Z");

const BRAUN = {
  product: "Braun Series 9 PRO 9467cc", price: "186,75 €", store: "Notino.fi", why: "Last year's flagship shaver at its lowest price",
  url: "https://bbs.io-tech.fi/threads/braun-series-9-pro-9467cc-parranajokone-pesuasemalla.689455/",
};
const BITDEFENDER = {
  product: "Bitdefender Total Security", price: "34,99 €", store: "Bitdefender", why: "Five devices for a year at half price",
  url: "https://bbs.io-tech.fi/threads/bitdefender-total-security-5-laitetta-1-vuosi-34-99eur.689138/",
};

/** The day's paper with Claude giving the Braun and Bitdefender Deals. */
async function paperWithDeals(options: { owner?: string | null } = {}) {
  const engine = fakeEngine(recordedRun((run) => Object.assign(run.output as object, { deals: [BRAUN, BITDEFENDER] }))).engine;
  const built = build({ engine, now: DEALS_DAY, ...options });
  expect(await built.app.job("make-paper")).toBe(0);
  return built;
}

type App = Awaited<ReturnType<typeof paperWithDeals>>["app"];

/** The Deals widget as `reader`'s page shows it. */
async function dealsOf(app: App, reader?: string, path = "/") {
  const { html } = await page(app, path, reader);
  return html.slice(html.indexOf('<section class="deals"'), html.indexOf("</section>", html.indexOf('<section class="deals"')));
}

/** The pressed state of each Deal's 👍 and 👎, as the owner's page shows them. */
async function dealVotes(app: App) {
  const widget = await dealsOf(app, OWNER);
  return [...widget.matchAll(/<li[\s\S]*?<\/li>/g)].map(([li]) => ({
    up: /value="up"[^>]*aria-pressed="true"/.test(li),
    down: /value="down"[^>]*aria-pressed="true"/.test(li),
  }));
}

test("the owner's 👍 on a Deal records and shows on the page", async () => {
  const { app } = await paperWithDeals();
  expect(await dealVotes(app)).toEqual([{ up: false, down: false }, { up: false, down: false }]);
  const forms = paths(await dealsOf(app, OWNER), /\/vote$/);
  expect(forms).toHaveLength(2);

  const response = await post(app, forms[1]!, { vote: "up" }, OWNER);

  expect(response.status).toBe(303);
  expect(response.location).toBe("/#deal-2");
  expect(await dealVotes(app)).toEqual([{ up: false, down: false }, { up: true, down: false }]);
  expect(app.feedback()).toEqual([expect.objectContaining({ kind: "up", who: OWNER, deal: expect.objectContaining({ product: BITDEFENDER.product }) })]);
});
