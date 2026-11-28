# morning-paper

A short daily news paper of about ten items that Claude picks from the web, served as a small Bun app.

Each morning the app gives Claude the date, the reader's Interest profile and the stories the last week's papers covered, and asks for structured items. Claude leaves out what was already covered and brings a story back only as an Update of the earlier item. Claude answers through `claude -p`, with web search and web fetch as its only tools. Any item whose link didn't come up in that run's searches or fetched pages is dropped. The paper then opens with 2–3 Must-know stories, followed by the rest grouped by Topic. The words used here are defined in [CONTEXT.md](CONTEXT.md).

TypeScript on Bun's built-ins only (`Bun.serve`, `bun:sqlite`, `bun test`). No dependencies and no build step.

## Run it

You need [Bun](https://bun.sh) and the [Claude Code CLI](https://code.claude.com), logged in or with a token (see below).

```sh
bun src/main.ts make-paper   # make today's paper and save it
bun src/main.ts serve        # serve the paper on $PORT: today's at /, the archive at /archive, a past one at /archive/YYYY-MM-DD
bun src/main.ts dry-run      # make one real paper, print it, save nothing
bun src/main.ts check-login  # check that Claude's login has more than ten days left
```

The jobs exit with:

| Code | Meaning |
|---|---|
| 0 | Done |
| 1 | No paper could be made (the engine failed, or too few items passed the link check) |
| 2 | Unknown command |
| 3 | Claude's login needs the owner: it was rejected, is missing, or ends within ten days. The last line printed says why and links the login page. |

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
| `MORNING_PAPER_TOKEN_FILE` | `data/claude-token` | A `claude setup-token` token, passed to Claude Code as `CLAUDE_CODE_OAUTH_TOKEN`. The login page writes it (mode 0600) and the date it was made to `<file>.made`. If the file is missing, Claude Code uses its own login. |
| `MORNING_PAPER_URL` | none | The address readers open the app at, such as `https://news.example`. The jobs' messages link the login page under it. Unset, they print the bare path `/claude-login`. |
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

Only the owner gets the Claude login page (see below). Every other reader sees the same paper with no buttons and no Note box, and their opens record nothing. The page works without JS. With JS a tap saves in the background. Every Feedback event is kept with who gave it and when.

## Claude's login

The app runs Claude Code on a `claude setup-token` token, which lasts a year. The owner makes one from a phone at `/claude-login`:

1. **Log in** (a post to `/claude-login/start`) starts `claude setup-token` in a pseudo-terminal and shows the claude.ai link it prints.
2. The owner opens the link, approves on claude.ai, and pastes the code it shows into the page (a post to `/claude-login/code`).
3. The app types the code, reads the token Claude Code prints, and saves it to `MORNING_PAPER_TOKEN_FILE`. The next run uses it.

One attempt runs at a time. An attempt not finished within ten minutes is stopped, and a wrong code ends it; either way the page offers a fresh start with a new link. The token is never printed or shown. Only the owner gets the page, and the posts are refused from another site's page. Every other reader gets 403.

Two things tell the owner to come back:

- A run that Claude Code refuses for its login (missing, invalid or expired) exits 3 and prints `No paper: Claude's login was rejected: <Claude Code's reason>. Log in at <MORNING_PAPER_URL>/claude-login`.
- `check-login` exits 3 when there's no token (`No Claude login yet. Log in at …/claude-login`) or when its year ends within ten days (`Claude's login ends on <day>, in <n> days. Log in again at …/claude-login`). Otherwise it prints the end date and exits 0. Run it daily. A token put in the file by hand, without the `.made` file, counts from the file's own date.

## Dry-run

```sh
bun src/main.ts dry-run
```

This makes one real paper and uses one paper's worth of allowance. It prints the paper, every dropped item and the reason it was dropped, the run's cost, and how far the plan's 5-hour and weekly windows moved. It works on an in-memory copy of the database, so it saves nothing, not even the seed profile. It exits 1 when no paper could be made, the same as `make-paper`.

## Test

```sh
bun test
```

The tests build the whole app with the engine, `claude setup-token` and the clock faked, on an in-memory SQLite, and drive it through HTTP requests and the jobs. The fake engine replays a recorded `claude -p` stream (`test/fixtures/paper-run.stream.jsonl`, invented content in the real event shapes), adjusted per test. A rejected login replays `test/fixtures/login-rejected.stream.jsonl` and `not-logged-in.stream.jsonl`, trimmed recordings of real runs with a bad token and with none. Running them costs nothing: no network, no Claude.

## Docker

The `Dockerfile` builds an image with Bun and a pinned Claude Code CLI. It expects a volume at `/data`, writable by uid 1000, holding the database, the seed profile, the token file and Claude Code's config dir. Every path can be overridden with the variables above.

```sh
docker build -t morning-paper .
docker run --rm -v "$PWD/data:/data" -e TZ=Europe/Paris -p 127.0.0.1:8080:8080 morning-paper
docker run --rm -v "$PWD/data:/data" -e TZ=Europe/Paris morning-paper bun src/main.ts make-paper
```
