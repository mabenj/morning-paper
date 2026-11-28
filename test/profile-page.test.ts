import { expect, test } from "bun:test";
import { build, fakeEngine, OWNER, PARTNER, page, plain, post, SEED } from "./helpers";

test("the owner reads the Interest profile on the profile page", async () => {
  const { app } = build();

  const { status, html } = await page(app, "/profile", OWNER);

  expect(status).toBe(200);
  expect(plain(html)).toContain("Cycling: road racing, the big tours");
  expect(plain(html)).toContain("Open source: releases and what's hot, incl. security fixes");
});

test("another Household member can't see the profile page", async () => {
  const { app } = build();

  for (const reader of [PARTNER, undefined]) {
    const { status, html } = await page(app, "/profile", reader);
    expect(status).toBe(403);
    expect(html).not.toContain("Cycling");
  }
});

test("the owner's paper links to the profile page, another member's doesn't", async () => {
  const { app } = build();
  await app.job("make-paper");

  expect((await page(app, "/", OWNER)).html).toContain('href="/profile"');
  expect((await page(app, "/", PARTNER)).html).not.toContain('href="/profile"');
});

test("the log starts with the seed profile", async () => {
  const { app } = build();

  const { html } = await page(app, "/profile", OWNER);

  expect(plain(html)).toContain("Saturday 14 March 2026");
  expect(plain(html)).toContain("Imported from the seed profile");
});

const EDITED = SEED.replace("- Space: missions and astronomy\n", "- Space: missions and astronomy\n- Chess: the world championship\n");

test("the owner edits the profile, the next paper is asked with it, and the log says the owner did it", async () => {
  const { engine, requests } = fakeEngine();
  const { app } = build({ engine });

  const response = await post(app, "/profile", { profile: EDITED, reason: "Following the championship this month." }, OWNER);

  expect(response.status).toBe(303);
  expect(response.location).toBe("/profile");
  const text = plain((await page(app, "/profile", OWNER)).html);
  expect(text).toContain("Chess: the world championship");
  expect(text).toContain(`Edited by ${OWNER}`);
  expect(text).toContain("Following the championship this month.");

  await app.job("make-paper");
  expect(requests[0]!.prompt).toContain("- Chess: the world championship");
});

test("an owner edit without a reason is still logged as the owner's", async () => {
  const { app } = build();

  await post(app, "/profile", { profile: EDITED }, OWNER);

  expect(plain((await page(app, "/profile", OWNER)).html)).toContain(`Edited by ${OWNER}`);
});

test("another Household member's edit is refused and changes nothing", async () => {
  const { engine, requests } = fakeEngine();
  const { app } = build({ engine });

  expect((await post(app, "/profile", { profile: "Topics:\n- Knitting\n" }, PARTNER)).status).toBe(403);
  expect((await post(app, "/profile", { profile: "Topics:\n- Knitting\n" })).status).toBe(403);

  await app.job("make-paper");
  expect(requests[0]!.prompt).not.toContain("Knitting");
  expect(plain((await page(app, "/profile", OWNER)).html)).not.toContain("Knitting");
});

test("an empty profile is refused", async () => {
  const { app } = build();

  expect((await post(app, "/profile", { profile: "  \n" }, OWNER)).status).toBe(400);
  expect(plain((await page(app, "/profile", OWNER)).html)).toContain("Cycling: road racing");
});

test("an edit posted from another site is refused", async () => {
  const { app } = build();

  const response = await app.fetch(
    new Request("http://paper.test/profile", {
      method: "POST",
      headers: { "remote-user": OWNER, origin: "https://elsewhere.example" },
      body: new URLSearchParams({ profile: "Topics:\n- Knitting\n" }),
    }),
  );

  expect(response.status).toBe(403);
  expect(plain((await page(app, "/profile", OWNER)).html)).not.toContain("Knitting");
});
