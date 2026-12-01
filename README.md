# morning-paper

A short daily news paper of about ten items that Claude picks from the web, served as a small Bun app.

Each morning the app gives Claude the date, the reader's Interest profile, the stories the last week's papers covered, the day's football Fixtures and the fresh threads of io-tech's deal forums, and asks for structured items, the notable games and the Deals. Claude leaves out what was already covered and brings a story back only as an Update of the earlier item. Claude answers through `claude -p`, with web search and web fetch as its only tools. Any item whose link didn't come up in that run's searches or fetched pages is dropped. The paper opens with its date, the day's Finnish name days and the flag day, if it is one, then the Feed lines as widgets: the day's weather with the daylight and the roads, a chart of the day's electricity prices, the Markets, and the day's notable football games with the final scores of the games the paper before picked. Then come 2–3 Must-know stories, then the rest grouped by Topic, and last the day's Deals, if any. The stories are set in a Times-like serif. Each item shows its headline and why it matters; its summary opens on a tap. Past the first three Must-know items, any more Claude marks go under their Topic instead. The words used here are defined in [CONTEXT.md](CONTEXT.md).

TypeScript on Bun's built-ins only (`Bun.serve`, `bun:sqlite`, `bun test`). No dependencies and no build step.

## Run it

You need [Bun](https://bun.sh) and the [Claude Code CLI](https://code.claude.com), logged in or with a token (see below).

```sh
bun src/main.ts make-paper   # make today's paper and save it
bun src/main.ts serve        # serve the paper on $PORT: today's at /, the archive at /archive, a past one at /archive/YYYY-MM-DD
bun src/main.ts dry-run      # make one real paper, print it, save nothing
bun src/main.ts revise-profile  # revise the Interest profile from the week's Feedback
bun src/main.ts check-login     # check that Claude's login has more than ten days left
```

The jobs exit with:

| Code | Meaning |
|---|---|
| 0 | Done |
| 1 | No paper could be made (the engine failed, or too few items passed the link check), or the profile couldn't be revised |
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

Items are written in English. An item whose source is in another language the profile says the reader reads, such as "read in Finnish and English", is written in that language.

### Configuration

| Variable | Default | What it is |
|---|---|---|
| `MORNING_PAPER_DB` | `data/morning-paper.sqlite` | The SQLite database |
| `MORNING_PAPER_SEED` | `data/seed-profile.txt` | Seed Interest profile, read only while the database has none |
| `MORNING_PAPER_TOKEN_FILE` | `data/claude-token` | A `claude setup-token` token, passed to Claude Code as `CLAUDE_CODE_OAUTH_TOKEN`. The login page writes it (mode 0600) and the date it was made to `<file>.made`. If the file is missing, `claude -p` falls back to Claude Code's own login, if it has one, but `check-login` only knows the token file and exits 3 (`No Claude login yet`). |
| `MORNING_PAPER_URL` | none | The address readers open the app at, such as `https://news.example`. The jobs' messages link the login page under it. Unset, they print the bare path `/claude-login`. |
| `MORNING_PAPER_OWNER` | none | The owner's Sign-in name. Only this reader gets 👍/👎 and the Note box, and only their Feedback is recorded. Unset, nobody's is. |
| `PORT`, `HOST` | `8080`, `0.0.0.0` | Where `serve` listens |
| `MORNING_PAPER_LATLON` | none | Where the weather line is for, as `lat,lon` (e.g. `60.17,24.94`). Unset, the weather line says there's no forecast; anything but two numbers counts as unset, with a warning when the app starts. |
| `MORNING_PAPER_PLACE` | none | The place's name, shown at the start of the weather line |
| `TZ` | the system's | The paper's day is the local date in this time zone. The spot price and the weather cover that day. |

The name days come from `namedays.json` in the data dir, the folder `MORNING_PAPER_DB` is in. It maps each date, 29 February included, to its Finnish names in the almanac's order: `{"01-01": [], "01-02": ["…"], "01-03": ["…", "…"], …}`. New Year's Day, 29 February and Christmas Day have no names in the Finnish calendar, so their lists are empty. The list is the University of Helsinki almanac office's (Almanakkatoimisto), which is under catalogue protection: publishing more than two weeks of it takes a licence, so it is kept out of this repo and the owner supplies the file. Without it, or for a date it doesn't have, the paper just shows no name days. Each paper keeps the name days it was made with, so an archived paper shows them as they were that day.

Every run of `claude -p` uses Claude Opus 5.5 at effort high, runs from an empty directory, and has MCP servers, skills, plugins, hooks and CLAUDE.md switched off. A run takes a few minutes. Claude Code reports its cost at API prices, roughly $1 a paper, and the paper shows that figure in its footer. On a Claude plan login, the run uses the plan's allowance instead and isn't billed.

### Who's reading

The app expects a sign-in proxy in front of it that sets the `Remote-User` header to the signed-in name and drops any `Remote-User` the browser sent. It trusts that header, so keep the port reachable only through the proxy.

The reader named by `MORNING_PAPER_OWNER` is the owner and gives Feedback:

- 👍/👎 on each item post to `/papers/<id>/items/<n>/vote`, and on each Deal to `/papers/<id>/deals/<n>/vote`. The latest vote on an item or Deal is the one that stands.
- Each item's link is `/papers/<id>/items/<n>/open`, and each Deal's `/papers/<id>/deals/<n>/open`. It redirects to the article or io-tech thread stored with that item or Deal, and records an open when the owner clicks it.
- A Note posts to `/papers/<id>/note`. Notes not yet applied go into the next morning's prompt, and count as applied once that paper is saved.

Only the owner gets the Claude login page (see below). Every other reader sees the same paper with no buttons and no Note box, and their opens record nothing. The page works without JS. With JS a tap saves in the background. Every Feedback event is kept with who gave it and when.

## Claude's login

The app runs Claude Code on a `claude setup-token` token, which lasts a year. The owner makes one from a phone at `/claude-login`:

1. **Log in** (a post to `/claude-login/start`) starts `claude setup-token` in a pseudo-terminal and shows the claude.ai link it prints.
2. The owner opens the link, approves on claude.ai, and pastes the code it shows into the page (a post to `/claude-login/code`).
3. The app types the code, reads the token Claude Code prints, and saves it to `MORNING_PAPER_TOKEN_FILE`. The next run uses it.

One attempt runs at a time. An attempt not finished within ten minutes is stopped, and a wrong code ends it; either way the page offers a fresh start with a new link. The token is never printed or shown. Only the owner gets the page, and the posts are refused from another site's page. Every other reader gets 403.

Two things tell the owner to come back:

- A run that Claude Code refuses for its login (missing, invalid or expired) exits 3 and prints `No paper: Claude's login was rejected: <Claude Code's reason>. Log in at <MORNING_PAPER_URL>/claude-login`. `revise-profile` does the same, starting `Profile not revised:`.
- `check-login` exits 3 when there's no token (`No Claude login yet. Log in at …/claude-login`) or when its year ends within ten days (`Claude's login ends on <day>, in <n> days. Log in again at …/claude-login`). Otherwise it prints the end date and exits 0. Run it daily. A token put in the file by hand, without the `.made` file, counts from the file's own date.

### Feed lines

The lines above the Must-know items come from free, keyless data sources, fetched while Claude makes the paper. The football Fixtures and the deal threads are fetched before, because Claude picks from them, but what the football widget shows of a game still comes from ESPN or veikkausliiga.com. Their figures go from the source's answer to the page with only rounding for display, and never pass through Claude. Each feed tries its primary source, then its backup. A feed whose sources fail leaves its widget empty and says so ("No prices this morning."); the roads, which have no backup, are just left out. The paper is still made, and the job's output says which source failed and why.

The paper saves what its widgets draw: the hourly forecast from 06 to 23, every price slot of the day, each Markets figure's change, the roads, the picked games with their Fixture data and Claude's reasons, last night's scores, and the Deals. A paper made before the widgets shows its row of figures instead, and one made before that its lines in full.

| Line | Primary | Backup |
|---|---|---|
| Weather, 06:00–23:00: low and high, conditions, wind, each hour's temperature, sky and precipitation | [FMI open data](https://en.ilmatieteenlaitos.fi/open-data), edited forecast | [MET Norway Locationforecast](https://api.met.no/weatherapi/locationforecast/2.0/documentation) |
| Roads around the place: normal, poor or very poor, from when, and the surface | [Fintraffic road weather forecasts](https://www.digitraffic.fi/en/road-traffic/), via Digitraffic | none |
| Spot price for Finland, c/kWh incl. VAT: every slot of the day, its average, the 4 cheapest and 4 dearest hours | [sahkotin.fi](https://sahkotin.fi/api) | [spot-hinta.fi](https://api.spot-hinta.fi/swagger/ui) |
| OMX Helsinki 25, S&P 500, Nasdaq Composite, STOXX 600: the change at the previous close | Yahoo Finance `v7/finance/spark` | CNBC's quote service |
| EUR/USD | [ECB euro reference rate](https://data-api.ecb.europa.eu) | Yahoo Finance `EURUSD=X` |
| Football: the day's Fixtures, each with its kickoff, teams and competition, and yesterday's final scores | ESPN's soccer scoreboard, `site.api.espn.com/apis/site/v2/sports/soccer/<league>/scoreboard?dates=YYYYMMDD`; Veikkausliiga from veikkausliiga.com's match list, `www.veikkausliiga.com/tilastot/<year>/veikkausliiga/ottelut/?group=0` | none |
| Deals: the deal forums' threads with a post in the last two days | io-tech's forum RSS, `bbs.io-tech.fi/forums/<forum>/index.rss?order=post_date` | none |

#### Football

Claude gets the day's Fixtures and picks the notable games, with no cap: top clubs or nations meeting, finals, semi-finals and other decisive knockout games, title races and relegation fights. Each pick is a Fixture's id and a short reason. The widget shows each pick's kickoff in local time, its teams and competition from ESPN or veikkausliiga.com, and Claude's reason. A pick that isn't a Fixture is ignored, and the job's output names it. A Finland men's game (ESPN team id 458) is always shown, without a reason if Claude didn't pick it. The prompt also tells Claude that no Item may merely announce a game. On a day with no picks the widget isn't there at all. When neither ESPN nor veikkausliiga.com can be read, the widget says "No fixtures this morning." and Claude is told to pick none.

Below the day's games the widget shows last night's scores: the final scores of the games the paper before picked, plus any Finland men's game of the day before, picked or not. A game that went past 90 minutes says so: "Cape Verde 1–1 Finland (4–2 pens)", "(a.e.t.)". The paper before is yesterday's; after a day without a paper there are no scores. The scores come from the same sources as the Fixtures. ESPN's scoreboards are read for one more day back when there is a paper before, and a game counts once ESPN marks it completed (`status.type.completed`), which a cancelled or abandoned game never is. veikkausliiga.com's match list holds the whole season, scores included: a Veikkausliiga game counts once it has a score and 2 h 15 min have passed since its kickoff, since the page has no finished flag. When a picked game's source couldn't be read, the widget says "Some of yesterday's scores couldn't be read." and still shows the day's games. A game that wasn't finished, such as one postponed, is just left out.

The Fixtures come from these ESPN leagues: the top divisions of England, Spain, Italy, Germany and France; the Champions League, Europa League and Conference League; the FA Cup, Copa del Rey, DFB-Pokal and Coppa Italia; and the men's World Cup, Euros, their qualifiers, the Nations League and friendlies. Women's competitions aren't read. ESPN's days are US Eastern days, so the app reads each league's scoreboard for the paper's date and the day before (and the day before that for last night's scores), and keeps the games that kick off on the paper's local date (or the day before, for the scores). Postponed and cancelled games are left out. Like Yahoo's, ESPN's API is unofficial: no key, no published terms for it.

ESPN has no data for Veikkausliiga, so its games come from veikkausliiga.com's match list: one public page with every game of the season of the paper's year, and no published terms. The app asks for `group=0`, every stage of the season; without it the page lists only the first. The page gives kickoffs in Finnish time, and the app reads them as such, summer or winter. The games' ids start `veikkausliiga-` so they never meet an ESPN id. When veikkausliiga.com fails, or its page doesn't read as expected, the job's output says so and why, and the ESPN games are still there, and the other way round. Until the next season's list is published, the new year's page is missing (HTTP 404), which means no Veikkausliiga games yet, not a failure. A game whose kickoff time isn't set yet is left out until the list gives one. The site's TLS chain needs an extra certificate; see [Docker](#docker).

#### Deals

The deals Feed reads the RSS of io-tech's four "Hyvät tarjoukset" forums: tekniikkatarjoukset (101), pelitarjoukset (102), ruoka-ja-taloustarviketarjoukset (103) and muut-tarjoukset (104). With `?order=post_date` each gives its 50 newest threads by start date, without the pinned ones. The RSS dates a thread by its latest post, not its start, so the Feed keeps the threads with a post in the last two days. Each goes to Claude with its forum, title, link, latest post, reply count and opening post, which holds the deal's product, price and store. The prompt also gives the latest page of each forum's pinned "★ Hyvät … tarjoukset ★" thread for Claude to fetch, the Deals of the last 30 days' papers, and what a very good deal is: one the reader would regret missing, judged mainly by how warmly the forum received it, of any kind, not ended and not older than about two days. Most days have none or one.

A Deal is dropped, and the job's output names it, when its link isn't io-tech's, when it links to a pinned thread's page rather than the deal's post, when an earlier paper or a Deal before it in the same run gave the same thread (or, in a pinned thread, the same post), or when its link came neither from the Feed nor from the run's searches and fetched pages. Deals never count toward the items, so they can't save a run with too few. The widget comes last, after the Topics: each Deal as product · price · store with Claude's line on why, linking to its io-tech thread through the app, with the owner's 👍/👎 (see [Who's reading](#whos-reading)). On a day without Deals it isn't there at all. When no forum can be read, it says "The deal forums couldn't be read this morning." and Claude is told to give none. io-tech has no deal-ended prefix, so Claude judges that from the thread. io-tech's `robots.txt` disallows Claude's crawler, so a fetch of the pinned threads may fail; the Feed's own threads don't depend on it.

Two things on the page need no feed. Sunrise, sunset and the day's length are worked out from `MORNING_PAPER_LATLON`. The flag days are the Ministry of the Interior's official and established ones, in `src/flagdays.ts`; one-off flag days, such as election days, aren't known.

The footer credits the source each line came from, as FMI, MET Norway and Fintraffic (CC BY 4.0) and the ECB ask. Every request sends the User-Agent `morning-paper/0.1`. Yahoo and CNBC refuse requests without one, and MET Norway asks for one that identifies the client.

The index sources have no official API: Yahoo's terms forbid automated collection, and CNBC's endpoint is its website's backend. No keyless source with clean terms covers these four indices. The paper makes one call a day.

The strip shows each index's last finished session and its change from the one before. A dry-run made while a market is open shows the session before, with its date when it isn't the newest figure's.

### The Interest profile and its weekly revision

The owner reads the Interest profile at `/profile`, with its log: every change, newest first, with who made it, why, and the profile as it was after it. The owner edits it there (a post to `/profile` with `profile` and an optional `reason`), and the edit is logged as theirs. Every other reader gets 403 there.

`revise-profile` is meant to run once a week, on Sunday night, from a timer outside the app. It gives Claude the current profile and the owner's Feedback of the last 7 days: the vote that stands on each item and each Deal, the items and Deals opened, and the Notes. Deal lines are marked "Deal", and Claude keeps what it learns from them in the profile apart from the Topics; the next papers weigh that when picking Deals. Votes and opens on Must-know items are left out, so learning never touches them. Claude returns a revised profile and a short reason. The new profile replaces the old, and the log records the change with its reason. A week with no Feedback asks Claude nothing and changes nothing.

It exits 0 when the profile was revised or there was nothing to learn from, and 1 when the run failed or Claude's answer had no profile or no reason; the profile is then left as it was. A usage error exits 2.

The owner's paper on a Monday opens with "Your profile this week": the reason of the latest revision in the week before that paper was made. Other days, and other readers, don't get it.

## Dry-run

```sh
bun src/main.ts dry-run
```

This makes one real paper and uses one paper's worth of allowance. It prints the paper with its Feed lines and Deals, every feed that failed, every dropped item and Deal and the reason it was dropped, the run's cost, and how far the plan's 5-hour and weekly windows moved. It works on an in-memory copy of the database, so it saves nothing, not even the seed profile. It exits 1 when no paper could be made, the same as `make-paper`.

## Test

```sh
bun test
```

The tests build the whole app with the engine, `claude setup-token` and the clock faked, on an in-memory SQLite, and drive it through HTTP requests and the jobs. The fake engine replays a recorded `claude -p` stream (`test/fixtures/paper-run.stream.jsonl`, invented content in the real event shapes), adjusted per test. The fake feeds replay responses recorded from the real sources on 28.11.2026 (`test/fixtures/feeds/`, coordinates changed), ESPN scoreboards and veikkausliiga.com's 2026 match list recorded on 1.12.2026 (`espn-scoreboard-*.json`, `veikkausliiga-ottelut-2026.html`, trimmed) and io-tech's deal forum RSS recorded the same day (`iotech-*.rss`, items dropped), with a source made to fail per test. A rejected login replays `test/fixtures/login-rejected.stream.jsonl` and `not-logged-in.stream.jsonl`, trimmed recordings of real runs with a bad token and with none. The name days come from a small made-up table (`test/fixtures/namedays.json`). Running them costs nothing: no network, no Claude.

## Docker

The `Dockerfile` builds an image with Bun and a pinned Claude Code CLI. It expects a volume at `/data`, writable by uid 1000, holding the database, the seed profile, the token file, the name-day table and Claude Code's config dir. Every path can be overridden with the variables above.

```sh
docker build -t morning-paper .
docker run --rm -v "$PWD/data:/data" -e TZ=Europe/Paris -p 127.0.0.1:8080:8080 morning-paper
docker run --rm -v "$PWD/data:/data" -e TZ=Europe/Paris morning-paper bun src/main.ts make-paper
```

veikkausliiga.com sends its certificate without the intermediate that signed it, ZeroSSL ECC DV SSL CA 2. Browsers fetch the missing intermediate themselves, but Bun doesn't, so the fetch fails with `UNABLE_TO_VERIFY_LEAF_SIGNATURE`. The repo keeps that public intermediate in `certs/zerossl-ecc-dv-ssl-ca-2.pem`, converted to PEM from `http://crt.sectigo.com/ZeroSSLECCDVSSLCA2.crt`, the address the site's certificate names (SHA-256 `BE:C8:4F:CE:0D:AA:42:3F:3B:3E:ED:38:EA:48:06:6C:C5:61:8F:52:44:AD:65:CD:9F:86:24:A8:13:FA:4C:3D`, valid until 2035). The image sets `NODE_EXTRA_CA_CERTS` to it, so Bun trusts it besides its usual roots and still verifies every certificate. Outside Docker, set the same variable, or Veikkausliiga fails while the rest of the paper is made:

```sh
NODE_EXTRA_CA_CERTS=certs/zerossl-ecc-dv-ssl-ca-2.pem bun src/main.ts make-paper
```

If the site starts sending its full chain or moves to another CA, the extra certificate does no harm.
