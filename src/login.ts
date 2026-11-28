// Claude's login from the owner's phone: drives `claude setup-token` in a terminal and keeps the token it prints.
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

/** A running `claude setup-token` in a terminal: what it prints goes to `onOutput`, `write` types into it. */
export type LoginTerminal = { write(text: string): void; kill(): void; exited: Promise<unknown> };
/** The seam to the login process, so tests drive the page with no real Claude. */
export type StartLogin = (onOutput: (text: string) => void) => LoginTerminal;

/** How the last attempt ended, for the page to say. */
export type LoginOutcome = "saved" | "wrong-code" | "timed-out" | "no-link";
/** When the saved token was made and when its year runs out. */
export type TokenDates = { made: Date; ends: Date };

/** setup-token has no timeout of its own: an attempt not finished by then is killed. */
export const ATTEMPT_MS = 10 * 60 * 1000;
/** How long to wait for the link after starting, and for the token after the code. */
const WAIT_MS = 30 * 1000;

const URL_PATTERN = /https:\/\/claude\.ai\/oauth\/authorize\?\S+(?=\s)/;
const TOKEN_MARKER = "Your OAuth token";
const TOKEN_PATTERN = /sk-ant-[A-Za-z0-9_-]+(?=[^A-Za-z0-9_-])/;

/** The terminal's text as a person would read it: cursor moves become line breaks, colours go. */
const readable = (raw: string) => Bun.stripANSI(raw.replace(/\x1b\[[0-9;?]*[A-HJKSTf]/g, "\n"));

type Attempt = {
  terminal: LoginTerminal;
  startedAt: number;
  output: string;
  ended: boolean;
  /** The code has been typed: a second post of it (a double tap) waits for nothing. */
  submitted: boolean;
  /** Wakes whoever waits on the terminal's next output or its end. */
  wake: () => void;
  timer: ReturnType<typeof setTimeout>;
};

export function createLogin(deps: { start: StartLogin; tokenFile: string; now: () => Date }) {
  let attempt: Attempt | null = null;
  let outcome: LoginOutcome | null = null;

  function end(how: LoginOutcome) {
    if (!attempt) return;
    clearTimeout(attempt.timer);
    attempt.terminal.kill();
    attempt = null;
    outcome = how;
  }

  /** The running attempt, unless it's past its ten minutes. */
  function current() {
    if (attempt && deps.now().getTime() - attempt.startedAt >= ATTEMPT_MS) end("timed-out");
    return attempt;
  }

  /** Waits until `found` finds something in the attempt's output, it ends, or the wait runs out. */
  async function waitFor<T>(a: Attempt, found: (text: string) => T | null): Promise<T | null> {
    const deadline = Date.now() + WAIT_MS;
    while (true) {
      const value = found(readable(a.output));
      if (value !== null || a.ended || Date.now() >= deadline) return value;
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, deadline - Date.now());
        a.wake = () => (clearTimeout(timer), resolve());
      });
    }
  }

  const linkIn = (text: string) => text.match(URL_PATTERN)?.[0] ?? null;

  function save(token: string) {
    mkdirSync(dirname(deps.tokenFile), { recursive: true });
    const made = deps.now().toISOString();
    for (const [path, text] of [[deps.tokenFile, `${token}\n`], [`${deps.tokenFile}.made`, `${made}\n`]] as const) {
      // The mode only applies to a new file, so a leftover from an interrupted save goes first.
      rmSync(`${path}.new`, { force: true });
      writeFileSync(`${path}.new`, text, { mode: 0o600 });
      renameSync(`${path}.new`, path);
    }
  }

  return {
    /** What the page shows: the link to approve while an attempt runs, and how the last one ended. */
    view() {
      const a = current();
      return { link: a ? linkIn(readable(a.output)) : null, outcome, token: tokenDates(deps.tokenFile) };
    },

    /** Starts an attempt and waits for its link. One at a time: while one runs, this does nothing. */
    async start() {
      if (current()) return;
      outcome = null;
      const a: Attempt = {
        terminal: null!, startedAt: deps.now().getTime(), output: "", ended: false, submitted: false, wake: () => {},
        // The real clock: the process is killed even if nobody comes back to the page.
        timer: setTimeout(() => attempt === a && end("timed-out"), ATTEMPT_MS),
      };
      a.timer.unref?.();
      try {
        a.terminal = deps.start((text) => ((a.output += text), a.wake()));
      } catch {
        clearTimeout(a.timer);
        outcome = "no-link";
        return;
      }
      a.terminal.exited.then(() => ((a.ended = true), a.wake()));
      attempt = a;
      if (!(await waitFor(a, linkIn)) && attempt === a) end("no-link");
    },

    /** Types the pasted `code#state` and keeps the token it gives. A wrong code ends the attempt. */
    async submit(code: string) {
      const a = current();
      if (!a || a.submitted) return;
      a.submitted = true;
      // The code and the Enter that submits it go as separate writes, or it's taken as part of the paste.
      a.terminal.write(code.trim());
      await Bun.sleep(200);
      a.terminal.write("\r");
      const token = await waitFor(a, (text) => {
        const after = text.indexOf(TOKEN_MARKER);
        return after < 0 ? null : (text.slice(after).match(TOKEN_PATTERN)?.[0] ?? null);
      });
      if (attempt !== a) return;
      if (token) save(token);
      end(token ? "saved" : "wrong-code");
    },
  };
}

/**
 * When the token in `tokenFile` was made, from the date saved beside it, or the file's own date for a token
 * put there by hand; and its year's end. Null when there's no token.
 */
export function tokenDates(tokenFile: string): TokenDates | null {
  if (!existsSync(tokenFile) || !readFileSync(tokenFile, "utf8").trim()) return null;
  const saved = existsSync(`${tokenFile}.made`) ? new Date(readFileSync(`${tokenFile}.made`, "utf8").trim()) : null;
  const made = saved && !Number.isNaN(saved.getTime()) ? saved : statSync(tokenFile).mtime;
  const ends = new Date(made);
  ends.setFullYear(ends.getFullYear() + 1);
  return { made, ends };
}
