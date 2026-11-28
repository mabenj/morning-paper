import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { build, OWNER, PARTNER, page, paths, plain, post } from "./helpers";

async function madePaper() {
  const built = build();
  await built.app.job("make-paper");
  return built;
}

/** The vote form of the paper's first item, as the owner's page offers it. */
async function firstVoteForm(app: Awaited<ReturnType<typeof madePaper>>["app"]) {
  const [form] = paths((await page(app, "/", OWNER)).html, /\/vote$/);
  expect(form).toBeDefined();
  return form!;
}

/** The pressed state of the first item's 👍 and 👎, as the owner's page shows them. */
async function firstItemVote(app: Awaited<ReturnType<typeof madePaper>>["app"]) {
  const { html } = await page(app, "/", OWNER);
  const article = html.slice(html.indexOf("<article"), html.indexOf("</article>"));
  const pressed = (value: string) => new RegExp(`value="${value}"[^>]*aria-pressed="true"`).test(article);
  return { up: pressed("up"), down: pressed("down") };
}

test("the owner's 👍 on an item records and shows on the page", async () => {
  const { app } = await madePaper();
  expect(await firstItemVote(app)).toEqual({ up: false, down: false });

  const response = await post(app, await firstVoteForm(app), { vote: "up" }, OWNER);

  expect(response.status).toBe(303);
  expect(await firstItemVote(app)).toEqual({ up: true, down: false });
});

test("the owner can change their mind: a 👎 after a 👍 is the vote that stands", async () => {
  const { app } = await madePaper();
  const form = await firstVoteForm(app);

  await post(app, form, { vote: "up" }, OWNER);
  await post(app, form, { vote: "down" }, OWNER);

  expect(await firstItemVote(app)).toEqual({ up: false, down: true });
  expect(app.feedback().map(({ kind, who }) => [kind, who])).toEqual([["up", OWNER], ["down", OWNER]]);
});

test("another Household member reads the same paper with no 👍/👎", async () => {
  const { app } = await madePaper();

  for (const reader of [PARTNER, undefined]) {
    const { html } = await page(app, "/", reader);
    expect(plain(html)).toContain("Probe returns its first close-up images");
    expect(html).not.toContain("👍");
    expect(html).not.toContain("👎");
    expect(paths(html, /\/vote$/)).toEqual([]);
    expect(html).not.toContain("<script");
  }
});

test("another Household member's vote is refused and records nothing", async () => {
  const { app } = await madePaper();
  const form = await firstVoteForm(app);

  expect((await post(app, form, { vote: "down" }, PARTNER)).status).toBe(403);
  expect((await post(app, form, { vote: "down" })).status).toBe(403);

  expect(await firstItemVote(app)).toEqual({ up: false, down: false });
  expect(app.feedback()).toEqual([]);
});

test("with no owner configured, nobody gets the 👍/👎", async () => {
  const { app } = build({ owner: null });
  await app.job("make-paper");

  const { html } = await page(app, "/", OWNER);
  expect(html).not.toContain("👍");
  expect(paths(html, /\/vote$/)).toEqual([]);
});

const ARTICLE = "https://orbitreport.example/missions/probe-first-close-up-outer-moon";

/** The paper's links to the probe story, as `reader`'s page offers them. */
async function probeLinks(app: Awaited<ReturnType<typeof madePaper>>["app"], reader?: string) {
  const { html } = await page(app, "/", reader);
  const article = html.slice(html.lastIndexOf("<article", html.indexOf("Probe returns")), html.indexOf("</article>", html.indexOf("Probe returns")));
  return paths(article, /./);
}

test("the owner's link opens are recorded, with who and when, and land on the article", async () => {
  const { app } = await madePaper();
  const links = await probeLinks(app, OWNER);
  expect(links.length).toBeGreaterThan(0);
  expect(links.every((link) => link.startsWith("/"))).toBe(true);

  const opened = await page(app, links[0], OWNER);

  expect(opened.status).toBe(302);
  expect(opened.location).toBe(ARTICLE);
  expect(app.feedback()).toEqual([
    expect.objectContaining({ kind: "open", who: OWNER, at: "2026-03-14T06:40:00.000Z", headline: "Probe returns its first close-up images of the outer moon", url: ARTICLE }),
  ]);
});

test("another Household member's links land on the article and record nothing", async () => {
  const { app } = await madePaper();

  for (const reader of [PARTNER, undefined]) {
    for (const link of await probeLinks(app, reader)) {
      const opened = await page(app, link, reader);
      expect(opened.status).toBe(302);
      expect(opened.location).toBe(ARTICLE);
    }
  }
  expect(app.feedback()).toEqual([]);
});

test("a link to anything but a stored item goes nowhere", async () => {
  const { app } = await madePaper();
  const [link] = await probeLinks(app, OWNER);

  for (const path of [link!.replace(/items\/\d+/, "items/99"), `${link}?to=https://evil.example/`, "/open?url=https://evil.example/"]) {
    const response = await page(app, path, OWNER);
    expect(response.location ?? "").not.toContain("evil.example");
  }
  expect((await page(app, link!.replace(/items\/\d+/, "items/99"), OWNER)).status).toBe(404);
});

test("the owner's Note saves and shows on the paper", async () => {
  const { app } = await madePaper();
  const { html } = await page(app, "/", OWNER);
  const [form] = paths(html, /\/note$/);
  expect(html).toContain('<textarea name="note"');

  const response = await post(app, form!, { note: "More local news, less funding rounds." }, OWNER);

  expect(response.status).toBe(303);
  expect(plain((await page(app, "/", OWNER)).html)).toContain("More local news, less funding rounds.");
  expect(app.feedback()).toEqual([
    expect.objectContaining({ kind: "note", who: OWNER, at: "2026-03-14T06:40:00.000Z", date: "2026-03-14", text: "More local news, less funding rounds." }),
  ]);
});

test("another Household member gets no Note box, and a Note from them is refused", async () => {
  const { app } = await madePaper();
  const [form] = paths((await page(app, "/", OWNER)).html, /\/note$/);

  const { html } = await page(app, "/", PARTNER);
  expect(html).not.toContain("<textarea");
  expect(paths(html, /\/note$/)).toEqual([]);

  expect((await post(app, form!, { note: "More cycling." }, PARTNER)).status).toBe(403);
  expect(plain((await page(app, "/", OWNER)).html)).not.toContain("More cycling.");
  expect(app.feedback()).toEqual([]);
});

test("a tap sent by the page's script gets a bare answer instead of a page reload, and still records", async () => {
  const { app } = await madePaper();
  const form = await firstVoteForm(app);

  const response = await app.fetch(
    new Request(`http://paper.test${form}`, {
      method: "POST",
      headers: { "remote-user": OWNER, origin: "https://paper.test" },
      body: new URLSearchParams({ vote: "up" }),
    }),
  );

  expect(response.status).toBe(204);
  expect(await firstItemVote(app)).toEqual({ up: true, down: false });
});

test("a vote posted from another site is refused", async () => {
  const { app } = await madePaper();
  const form = await firstVoteForm(app);

  const response = await app.fetch(
    new Request(`http://paper.test${form}`, {
      method: "POST",
      headers: { "remote-user": OWNER, origin: "https://elsewhere.example" },
      body: new URLSearchParams({ vote: "up" }),
    }),
  );

  expect(response.status).toBe(403);
  expect(app.feedback()).toEqual([]);
});

test("the owner can tap 👍/👎 on an archived paper and comes back to the item", async () => {
  const db = new Database(":memory:");
  await build({ db, now: new Date("2026-03-13T06:40:00Z") }).app.job("make-paper");
  const { app } = build({ db, now: new Date("2026-03-14T06:40:00Z") });

  const { html } = await page(app, "/archive/2026-03-13", OWNER);
  const [form] = paths(html, /\/vote$/);
  const response = await post(app, form!, { vote: "down" }, OWNER);

  expect(response.location).toBe("/archive/2026-03-13#item-1");
  expect((await page(app, "/archive/2026-03-13", OWNER)).html).toMatch(/value="down"[^>]*aria-pressed="true"/);
  expect((await page(app, "/archive/2026-03-13", PARTNER)).html).not.toContain("👎");
});

test("a tap on today's paper comes back to the item on today's page", async () => {
  const { app } = await madePaper();

  expect((await post(app, await firstVoteForm(app), { vote: "up" }, OWNER)).location).toBe("/#item-1");
});

test("a post whose body isn't a form is refused as a bad request and records nothing", async () => {
  const { app } = await madePaper();
  const [vote] = paths((await page(app, "/", OWNER)).html, /\/vote$/);
  const [note] = paths((await page(app, "/", OWNER)).html, /\/note$/);

  for (const path of [vote!, note!, "/profile", "/claude-login/code"]) {
    const response = await app.fetch(
      new Request(`http://paper.test${path}`, {
        method: "POST",
        headers: { "remote-user": OWNER, "content-type": "application/json" },
        body: JSON.stringify({ vote: "up" }),
      }),
    );
    expect({ path, status: response.status }).toEqual({ path, status: 400 });
  }
  expect(app.feedback()).toEqual([]);
});

test("another Household member's Feedback is refused whether or not the paper or item exists", async () => {
  const { app } = await madePaper();

  for (const path of ["/papers/1/items/99/vote", "/papers/99/items/0/vote", "/papers/99/note"]) {
    for (const reader of [PARTNER, undefined]) {
      const { status } = await post(app, path, { vote: "up", note: "More cycling." }, reader);
      expect({ path, status }).toEqual({ path, status: 403 });
    }
    expect({ path, status: (await post(app, path, { vote: "up", note: "More cycling." }, OWNER)).status }).toEqual({ path, status: 404 });
  }
});
