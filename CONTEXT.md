# Morning paper

The words this app uses for what it does. Code, tests and docs use these terms with these meanings.

**Paper** (Morning paper): one day's short news paper of about ten Items, made once in the morning and read on a phone. A day without one shows "No paper today" and links to the latest earlier Paper.

**Interest profile**: plain text saying what the reader cares about, in their own words, and naming the Topics. Claude reads it every morning. A fresh install imports it once from a seed file; after that the app's copy is the one that counts.

**Topic**: a subject area named in the Interest profile, such as "Cycling" or "Open source". Every Item belongs to one, and the paper groups Items under small Topic headers.

**Must-know**: the 2–3 biggest stories in the reader's country and the world that day, picked on breadth of coverage whatever the Interest profile says. They open the paper, and learning never changes how they are chosen.

**Name day**: a Finnish first name's day in the calendar, from the University of Helsinki almanac office's (Almanakkatoimisto) list of Finnish names. The day's name days sit under the Paper's date, on one line with the flag day when there is one ("Nimipäivä: Oskari, Oskar"). The list is under catalogue protection, so it isn't in the repo: the owner keeps it as `namedays.json` in the data dir, beside the database. Without it, the date line just has no name days.

**Feed line**: one of the lines that open a Paper, above the Must-know items: the day's weather, the roads around the place, the electricity spot price, and the Markets strip (OMX Helsinki 25, S&P 500, Nasdaq, STOXX 600 and EUR/USD at the previous close). The football widget after the Markets is a Feed line too: the day's notable games, each with its kickoff, teams and competition from its Feed, while Claude chooses which Fixtures show and gives each a short reason. Below them are the final scores of the games the Paper before picked, and of a Finland men's game of the day before; after a day without a Paper there are none. The page draws them as widgets (weather with the roads, an electricity chart, the Markets, football); the dry-run prints them in full. Its figures come from a **Feed**, a free data source, and never from Claude. A Feed that fails leaves its line out and says so; it never stops the Paper.

**Fixture**: a game from the football Feed: its id, kickoff, teams and competition, from ESPN or, for Veikkausliiga, veikkausliiga.com (ids `veikkausliiga-…`). Claude picks the notable ones for the football widget by id; a pick that isn't a Fixture is ignored. A Finland men's game is always shown, picked or not.

**Deal**: a forum deal Claude picked for the Paper, shown apart from the Items at the very bottom, after the Topics: product, price, store, why it's worth it, and the link to its io-tech thread or post. Claude picks from the deals Feed, the threads of io-tech's four "Hyvät tarjoukset" forums with a post in the last two days, and from the pinned "★ Hyvät … tarjoukset ★" threads it fetches in the Run. The bar is high and judged by how warmly the forum received the deal, so most days have none or one. A Deal's link must be io-tech's and one the deals Feed gave or the Run found or fetched; a deal from a pinned thread links to its post. A Deal is shown once: one whose thread, or in a pinned thread whose post, an earlier Paper or the same Run already showed is dropped. Deals never count toward the Items.

**Item**: one story in a Paper: headline, source name, a 2–3 sentence summary, one line on why it matters, and the link to the article. Its text is in English, or in its source's language when the Interest profile says the reader reads that language. Its link must be one the run actually found or fetched, or the Item is dropped.

**Hot**: widely discussed by practitioners in the last day: covered by several independent outlets, or high on Hacker News, lobste.rs and the relevant subreddits, rather than a press release.

**Update**: an Item that continues a story from an earlier Paper, there only because the story moved on. It says what changed and links to the earlier Item. Claude sees the last week's Items to judge what is new.

**Archive**: the earlier Papers, listed by date. Each opens as it was.

**Feedback**: what the reader tells the paper: 👍 or 👎 on an Item or a Deal, the Item and Deal links they open, and Notes. Only the owner's Feedback counts.

**Note**: free text the owner leaves on a Paper to steer the next ones ("more local news, less funding rounds").

**Revision**: the weekly change Claude makes to the Interest profile from the week's Feedback, Must-know aside, with a short reason. Feedback on Deals teaches the profile what deals the reader values, apart from the Topics. Monday's Paper opens with that reason as "Your profile this week".

**Profile log**: every change to the Interest profile: the seed import, each Revision and each edit by the owner, with who made it and why.

**Engine**: what the app asks to make a Paper. The default runs Claude Code headless (`claude -p`) with web search and web fetch as its only tools.

**Run**: one Engine call that makes a Paper. A Run that fails, or that has too few Items left after the link check, makes no Paper, whatever its Deals.

**Dry-run**: a real Run whose Paper is printed and not saved.
