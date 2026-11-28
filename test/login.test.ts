import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import {
  AUTHORIZE_URL, build, clock, CODE, failedRun, fakeEngine, fakeSetupToken, freshTokenFile, OWNER, page, PARTNER, paths, plain, post, TOKEN,
} from "./helpers";

/** The exit code of a job that needs the owner to log in to Claude again. */
const NEEDS_LOGIN = 3;

test("a run rejected for Claude's login fails with its own exit code and a link to the login page", async () => {
  const { app, output } = build({ engine: fakeEngine(failedRun("login-rejected")).engine });

  expect(await app.job("make-paper")).toBe(NEEDS_LOGIN);
  expect(output()).toContain("Claude's login was rejected");
  expect(output()).toContain("Log in at https://news.example/claude-login");
});

test("a profile revision rejected for Claude's login fails the same way", async () => {
  const db = new Database(":memory:");
  const made = build({ db }).app;
  await made.job("make-paper");
  // A Topic item: Must-know Feedback isn't learned from, so it wouldn't make a week to revise.
  const form = paths((await page(made, "/", OWNER)).html, /\/items\/3\/vote$/)[0];
  await post(made, form!, { vote: "up" }, OWNER);

  const { app, output } = build({ db, engine: fakeEngine(failedRun("login-rejected")).engine });

  expect(await app.job("revise-profile")).toBe(NEEDS_LOGIN);
  expect(output()).toContain("Profile not revised: Claude's login was rejected");
  expect(output()).toContain("Log in at https://news.example/claude-login");
});

test("a run with no Claude login at all fails the same way", async () => {
  const { app, output } = build({ engine: fakeEngine(failedRun("not-logged-in")).engine });

  expect(await app.job("make-paper")).toBe(NEEDS_LOGIN);
  expect(output()).toContain("Log in at https://news.example/claude-login");
});

test("only the owner can open the login page or start a login", async () => {
  const setupToken = fakeSetupToken();
  const { app } = build({ login: setupToken.start });

  for (const reader of [PARTNER, undefined]) {
    expect((await page(app, "/claude-login", reader)).status).toBe(403);
    expect((await post(app, "/claude-login/start", {}, reader)).status).toBe(403);
    expect((await post(app, "/claude-login/code", { code: CODE }, reader)).status).toBe(403);
  }
  expect(setupToken.runs).toEqual([]);
  expect((await page(app, "/claude-login", OWNER)).status).toBe(200);
});

/** The login page as the owner sees it, as text, with the links and forms it offers. */
async function loginPage(app: ReturnType<typeof build>["app"]) {
  const { status, html } = await page(app, "/claude-login", OWNER);
  expect(status).toBe(200);
  return { html, text: plain(html), forms: paths(html, /^\/claude-login/), approve: paths(html, /^https:/).map(decode) };
}
const decode = (attr: string) => attr.replace(/&amp;/g, "&");

test("the owner logs in from the page: approve the link, paste the code, and the token is kept for the next runs", async () => {
  const setupToken = fakeSetupToken();
  const tokenFile = freshTokenFile();
  const { app, output } = build({ login: setupToken.start, tokenFile });
  expect((await loginPage(app)).text).toContain("There is no Claude login yet");

  expect(await post(app, "/claude-login/start", {}, OWNER)).toEqual({ status: 303, location: "/claude-login" });
  const waiting = await loginPage(app);
  expect(waiting.approve).toEqual([AUTHORIZE_URL]);
  expect(waiting.text).toContain(AUTHORIZE_URL);
  expect(waiting.forms).toEqual(["/claude-login/code"]);

  expect(await post(app, "/claude-login/code", { code: CODE }, OWNER)).toEqual({ status: 303, location: "/claude-login" });
  const done = await loginPage(app);
  expect(done.text).toContain("Logged in. The next paper uses the new login.");
  expect(done.text).toContain("made on Saturday 14 March 2026 and is good until Sunday 14 March 2027");
  expect(done.html).not.toContain(TOKEN);
  expect(output()).not.toContain(TOKEN);

  expect(readFileSync(tokenFile, "utf8").trim()).toBe(TOKEN);
  expect(statSync(tokenFile).mode & 0o777).toBe(0o600);
  expect(setupToken.runs).toEqual([{ killed: expect.any(Boolean), ended: true }]);
});

test("a token kept after an interrupted save is still readable only by its owner", async () => {
  const setupToken = fakeSetupToken();
  const tokenFile = freshTokenFile();
  mkdirSync(dirname(tokenFile), { recursive: true });
  writeFileSync(`${tokenFile}.new`, "half a token", { mode: 0o644 });
  const { app } = build({ login: setupToken.start, tokenFile });

  await post(app, "/claude-login/start", {}, OWNER);
  await post(app, "/claude-login/code", { code: CODE }, OWNER);

  expect(readFileSync(tokenFile, "utf8").trim()).toBe(TOKEN);
  expect(statSync(tokenFile).mode & 0o777).toBe(0o600);
});

test("a wrong code ends the attempt, keeps no token, and the page offers a fresh start with a new link", async () => {
  const setupToken = fakeSetupToken();
  const tokenFile = freshTokenFile();
  const { app } = build({ login: setupToken.start, tokenFile });
  await post(app, "/claude-login/start", {}, OWNER);

  await post(app, "/claude-login/code", { code: "not-the-code#St4te" }, OWNER);

  const after = await loginPage(app);
  expect(after.text).toContain("That code didn't work");
  expect(after.forms).toEqual(["/claude-login/start"]);
  expect(after.approve).toEqual([]);
  expect(existsSync(tokenFile)).toBe(false);

  await post(app, "/claude-login/start", {}, OWNER);
  expect((await loginPage(app)).approve).toEqual([AUTHORIZE_URL]);
  expect(setupToken.runs.length).toBe(2);
});

test("one login attempt at a time: starting again while one runs keeps the same one", async () => {
  const setupToken = fakeSetupToken();
  const { app } = build({ login: setupToken.start });

  await post(app, "/claude-login/start", {}, OWNER);
  await post(app, "/claude-login/start", {}, OWNER);

  expect(setupToken.runs).toEqual([{ killed: false, ended: false }]);
  expect((await loginPage(app)).forms).toEqual(["/claude-login/code"]);
});

test("an attempt left for ten minutes is stopped, and the page offers a fresh start", async () => {
  const setupToken = fakeSetupToken();
  const time = clock();
  const tokenFile = freshTokenFile();
  const { app } = build({ login: setupToken.start, now: time.now, tokenFile });
  await post(app, "/claude-login/start", {}, OWNER);

  time.advance(10 * 60 * 1000);

  const after = await loginPage(app);
  expect(after.text).toContain("more than ten minutes");
  expect(after.forms).toEqual(["/claude-login/start"]);
  expect(setupToken.runs).toEqual([{ killed: true, ended: true }]);

  await post(app, "/claude-login/code", { code: CODE }, OWNER);
  expect(existsSync(tokenFile)).toBe(false);
});

test("a login post from another site is refused", async () => {
  const setupToken = fakeSetupToken();
  const { app } = build({ login: setupToken.start });

  const response = await app.fetch(
    new Request("http://paper.test/claude-login/start", {
      method: "POST",
      headers: { "remote-user": OWNER, origin: "https://elsewhere.example" },
    }),
  );

  expect(response.status).toBe(403);
  expect(setupToken.runs).toEqual([]);
});

/** Logs the owner in through the page on `now`, keeping the token in `tokenFile`. */
async function loggedIn(tokenFile: string, now: Date) {
  const { app } = build({ now, tokenFile });
  await post(app, "/claude-login/start", {}, OWNER);
  await post(app, "/claude-login/code", { code: CODE }, OWNER);
}

test("the daily login check fails with a link to the login page while there's no login", async () => {
  const { app, output } = build();

  expect(await app.job("check-login")).toBe(NEEDS_LOGIN);
  expect(output()).toBe("No Claude login yet. Log in at https://news.example/claude-login");
});

test("the daily login check passes for most of the year and warns in the last ten days, linking the login page", async () => {
  const tokenFile = freshTokenFile();
  await loggedIn(tokenFile, new Date("2026-03-14T06:40:00Z"));
  const check = async (on: string) => {
    const { app, output } = build({ tokenFile, now: new Date(on) });
    return { code: await app.job("check-login"), said: output() };
  };

  expect(await check("2027-03-03T06:00:00Z")).toEqual({ code: 0, said: "Claude's login is good until Sunday 14 March 2027." });
  expect(await check("2027-03-05T06:00:00Z")).toEqual({
    code: NEEDS_LOGIN,
    said: "Claude's login ends on Sunday 14 March 2027, in 9 days. Log in again at https://news.example/claude-login",
  });
  expect(await check("2027-03-15T06:00:00Z")).toEqual({
    code: NEEDS_LOGIN,
    said: "Claude's login ended on Sunday 14 March 2027. Log in again at https://news.example/claude-login",
  });
});

test("a token put in the file by hand counts from the file's date", async () => {
  const tokenFile = freshTokenFile();
  mkdirSync(dirname(tokenFile), { recursive: true });
  writeFileSync(tokenFile, `${TOKEN}\n`, { mode: 0o600 });
  utimesSync(tokenFile, new Date("2026-11-28T12:00:00Z"), new Date("2026-11-28T12:00:00Z"));

  const { app, output } = build({ tokenFile, now: new Date("2027-11-19T06:00:00Z") });

  expect(await app.job("check-login")).toBe(NEEDS_LOGIN);
  expect(output()).toContain("Claude's login ends on Sunday 28 November 2027, in 9 days.");
});

test("the links in the jobs' messages are bare paths when the app's address isn't set", async () => {
  const { app, output } = build({ baseUrl: null });

  await app.job("check-login");
  expect(output()).toBe("No Claude login yet. Log in at /claude-login");
});
