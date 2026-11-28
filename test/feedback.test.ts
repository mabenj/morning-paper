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
});

test("another Household member reads the same paper with no 👍/👎", async () => {
  const { app } = await madePaper();

  for (const reader of [PARTNER, undefined]) {
    const { html } = await page(app, "/", reader);
    expect(plain(html)).toContain("Probe returns its first close-up images");
    expect(html).not.toContain("👍");
    expect(html).not.toContain("👎");
    expect(paths(html, /\/vote$/)).toEqual([]);
  }
});

test("another Household member's vote is refused and records nothing", async () => {
  const { app } = await madePaper();
  const form = await firstVoteForm(app);

  expect((await post(app, form, { vote: "down" }, PARTNER)).status).toBe(403);
  expect((await post(app, form, { vote: "down" })).status).toBe(403);

  expect(await firstItemVote(app)).toEqual({ up: false, down: false });
});

test("with no owner configured, nobody gets the 👍/👎", async () => {
  const { app } = build({ owner: null });
  await app.job("make-paper");

  const { html } = await page(app, "/", OWNER);
  expect(html).not.toContain("👍");
  expect(paths(html, /\/vote$/)).toEqual([]);
});
