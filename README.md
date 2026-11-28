# morning-paper

A short daily news paper of about ten items that Claude picks from the web, served as a small Bun app.

Each morning the app gives Claude the date, the reader's Interest profile and the stories the last week's papers covered, and asks for structured items. Claude leaves out what was already covered and brings a story back only as an Update of the earlier item. Claude answers through `claude -p`, with web search and web fetch as its only tools. Any item whose link didn't come up in that run's searches or fetched pages is dropped. The paper then opens with 2–3 Must-know stories, followed by the rest grouped by Topic. The words used here are defined in [CONTEXT.md](CONTEXT.md).

TypeScript on Bun's built-ins only (`Bun.serve`, `bun:sqlite`, `bun test`). No dependencies and no build step.

## Run it

You need [Bun](https://bun.sh) and the [Claude Code CLI](https://code.claude.com), logged in or with a token (see below).

```sh
bun src/main.ts make-paper   # make today's paper and save it (exit 1 if no paper could be made)
bun src/main.ts serve        # serve the paper on $PORT: today's at /, the archive at /archive, a past one at /archive/YYYY-MM-DD
bun src/main.ts dry-run      # make one real paper, print it, save nothing
bun src/main.ts revise-profile  # revise the Interest profile from the week's Feedback (exit 1 if it couldn't)
```

The first run imports the seed Interest profile from `MORNING_PAPER_SEED`. Once the app has a profile, it ignores the seed. The profile is plain text that names the Topics, for example:

```text
I live in Lakeside, a mid-sized town in Examplia, and read in English.

Topics, roughly in order of interest:
- Cycling: road racing, the big tours
- Lakeside: local news
- World: international news
- Open source: releases and what's hot
```

### Configuration

| Variable | Default | What it is |
|---|---|---|
| `MORNING_PAPER_DB` | `data/morning-paper.sqlite` | The SQLite database |
| `MORNING_PAPER_SEED` | `data/seed-profile.txt` | Seed Interest profile, read only while the database has none |
| `MORNING_PAPER_TOKEN_FILE` | `data/claude-token` | A `claude setup-token` token, passed to Claude Code as `CLAUDE_CODE_OAUTH_TOKEN`. If the file is missing, Claude Code uses its own login. |
| `MORNING_PAPER_OWNER` | none | The owner's Sign-in name. Only this reader gets 👍/👎 and the Note box, and only their Feedback is recorded. Unset, nobody's is. |
| `PORT`, `HOST` | `8080`, `0.0.0.0` | Where `serve` listens |
| `TZ` | the system's | The paper's day is the local date in this time zone |

Every run of `claude -p` uses Claude Opus 5.5 at effort high, runs from an empty directory, and has MCP servers, skills, plugins, hooks and CLAUDE.md switched off. A run takes a few minutes. Claude Code reports its cost at API prices, roughly $1 a paper, and the paper shows that figure in its footer. On a Claude plan login, the run uses the plan's allowance instead and isn't billed.

### Who's reading

The app expects a sign-in proxy in front of it that sets the `Remote-User` header to the signed-in name and drops any `Remote-User` the browser sent. It trusts that header, so keep the port reachable only through the proxy.

The reader named by `MORNING_PAPER_OWNER` is the owner and gives Feedback:

- 👍/👎 on each item post to `/papers/<id>/items/<n>/vote`. The latest vote on an item is the one that stands.
- Each item's link is `/papers/<id>/items/<n>/open`. It redirects to the article stored with that item, and records an open when the owner clicks it.
- A Note posts to `/papers/<id>/note`. Notes not yet applied go into the next morning's prompt, and count as applied once that paper is saved.

Every other reader sees the same paper with no buttons and no Note box, and their opens record nothing. The page works without JS. With JS a tap saves in the background. Every Feedback event is kept with who gave it and when.

### The Interest profile and its weekly revision

The owner reads the Interest profile at `/profile`, with its log: every change, newest first, with who made it, why, and the profile as it was after it. The owner edits it there (a post to `/profile` with `profile` and an optional `reason`), and the edit is logged as theirs. Every other reader gets 403 there.

`revise-profile` is meant to run once a week, on Sunday night, from a timer outside the app. It gives Claude the current profile and the owner's Feedback of the last 7 days: the vote that stands on each item, the items opened, and the Notes. Votes and opens on Must-know items are left out, so learning never touches them. Claude returns a revised profile and a short reason. The new profile replaces the old, and the log records the change with its reason. A week with no Feedback asks Claude nothing and changes nothing.

It exits 0 when the profile was revised or there was nothing to learn from, and 1 when the run failed or Claude's answer had no profile or no reason; the profile is then left as it was. A usage error exits 2.

The owner's paper on a Monday opens with "Your profile this week": the reason of the latest revision in the week before that paper was made. Other days, and other readers, don't get it.

## Dry-run

```sh
bun src/main.ts dry-run
```

This makes one real paper and uses one paper's worth of allowance. It prints the paper, every dropped item and the reason it was dropped, the run's cost, and how far the plan's 5-hour and weekly windows moved. It works on an in-memory copy of the database, so it saves nothing, not even the seed profile. It exits 1 when no paper could be made, the same as `make-paper`.

## Test

```sh
bun test
```

The tests build the whole app with the engine and the clock faked, on an in-memory SQLite, and drive it through HTTP requests and the jobs. The fake engine replays a recorded `claude -p` stream (`test/fixtures/paper-run.stream.jsonl`, invented content in the real event shapes), adjusted per test. Running them costs nothing: no network, no Claude.

## Docker

The `Dockerfile` builds an image with Bun and a pinned Claude Code CLI. It expects a volume at `/data`, writable by uid 1000, holding the database, the seed profile, the token file and Claude Code's config dir. Every path can be overridden with the variables above.

```sh
docker build -t morning-paper .
docker run --rm -v "$PWD/data:/data" -e TZ=Europe/Paris -p 127.0.0.1:8080:8080 morning-paper
docker run --rm -v "$PWD/data:/data" -e TZ=Europe/Paris morning-paper bun src/main.ts make-paper
```
