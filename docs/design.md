# Design

VizPilot: upload a dataset, see which charts suit it, shape a chart by clicking or by asking an assistant. Every change is a step in a saved history.

## Parts

| Folder | What | Runs |
|---|---|---|
| `vizkit/` | The visualization library: chart types as data, actions, views, descriptions for agents. No DOM | server, browser, tests |
| `shared/` | The HTTP contract (`api.ts`, types only) and the reading of uploaded files (`parse.ts`) | server, browser |
| `server/` | Express 5 API: sign-in, datasets, visualizations, history, chat, agent tools | Cloud Run `vizpilot` |
| `web/` | React 19 + Vite. Charts drawn with D3 and Observable Plot from vizkit views | served by `server` |
| `agents/` | This app's copy of the MultiPaaS agent service: its image plus `agents.json`, and one route of ours (`forget.py`) | Cloud Run `vizpilot-agents` |
| `data/` | Sample datasets and the example visualizations | loaded at startup |

Postgres on Neon in production, PGlite (in memory) in development and tests. `vizkit` is an npm workspace package (TypeScript source, no build step), imported by name; the server build bundles it. Other imports between folders are relative.

## The one idea

`computeView(state, rows, profile) -> ChartView`. A chart's whole configuration is a `VizState`. It changes only through `VizAction`s, applied by `applyAction`. The browser's controls and the assistant's tool both send actions to `POST /api/visualizations/:id/actions`-equivalent code on the server, which applies them and saves a step. So an assistant's change is identical to a person's clicks.

The server always holds the current state (it is the source of truth). The browser applies an action optimistically with the same vizkit code, then takes the server's answer.

## Chart types

Each chart type is one file in `vizkit/src/charts/`, holding a `ChartDef`: its public `ChartSpec`, its recommendation rule, and fields for where it behaves unlike other charts with the same view. Shared code reads those fields and never tests a chart's id. `charts/shared.ts` has the definition and what several charts share; `charts.ts` lists them in gallery order. How to add one: [vizkit/README.md](../vizkit/README.md#adding-a-chart-type).

## vizkit functions (`vizkit/src/index.ts`)

```ts
profileDataset(rows: Record<string, unknown>[], columns?: string[]): DatasetProfile
coerceRows(rows: Record<string, unknown>[], profile: DatasetProfile): Row[]
CHART_SPECS: ChartSpec[];  getChartSpec(id: string): ChartSpec   // throws VizError for an unknown id
recommendCharts(profile: DatasetProfile): Recommendation[]
defaultState(chartType: string, profile: DatasetProfile): VizState
applyAction(state: VizState, action: VizAction, profile: DatasetProfile): ActionResult
applyActions(state: VizState, actions: VizAction[], profile: DatasetProfile): ActionResult  // summaries joined with ", then "
validateState(state: VizState, profile: DatasetProfile): string | null
computeView(state: VizState, rows: Row[], profile: DatasetProfile): ChartView
describeView(state: VizState, view: ChartView, profile: DatasetProfile): string
describeChartType(id: string): string
describeState(state: VizState, profile: DatasetProfile): string
describeProfile(profile: DatasetProfile): string
ACTION_SCHEMA: object            // JSON Schema of one VizAction (a oneOf on `type`)
parseActions(value: unknown): VizAction[]
```

Chart ids (21): `bar`, `grouped_bar`, `stacked_bar`, `lollipop`, `line`, `multi_line`, `area`, `stacked_area`, `pie`, `donut`, `histogram`, `box`, `strip`, `scatter`, `bubble`, `heatmap`, `treemap`, `sunburst`, `radar`, `treelike`, `lifeflow`.

Views: `series` for bar, grouped_bar, stacked_bar, lollipop, line, multi_line, area, stacked_area, pie, donut, heatmap, radar. `bins` for histogram. `boxes` for box. `points` for strip (x is the group index, y the value), scatter, bubble. `hierarchy` for treemap, sunburst, treelike. `sequences` for lifeflow.

Rules:
- Type inference: a column is `number` if at least 95% of its values parse as numbers; `date` if they parse as ISO dates or common date formats (a 4-digit year column stays `number`, but charts accept it on a time axis); `boolean` for true/false/yes/no; `category` if distinct values <= max(20, 5% of rows) or <= 50; otherwise `text`.
- `group_by` on a cartesian chart sets `color`, and may switch the type: `bar` -> `grouped_bar`, `line` -> `multi_line`, `area` -> `stacked_area`. With `null` it clears `color` and switches back. On a hierarchy chart it appends a level (null removes the last level).
- `set_chart_type` keeps every role and option the new type can use, and fills required roles from `defaultState` where missing. `x` + `color` become `levels: [x, color]` when moving to a hierarchy, and back.
- Views are capped: at most 200 x values, 20 groups (the rest become "Other"), 2,000 points (even sample, seeded so it is stable), 2,000 hierarchy nodes (smallest children folded into `hiddenChildren`).
- `Labels` are always filled: title such as "Mean GNP by Continent", axis titles with the aggregate ("Mean of GNP"), subtitle with filters and limits ("Top 10 · Continent is Asia, Europe").

## Empty charts

`computeView` never gives back a chart with nothing to see. When no mark would have a size (no rows, a column with no numbers,
all zeros, a treemap of negative numbers, ...) it returns an empty view whose message says why and what would help
(`vizkit/src/empty.ts`). If nothing in the data or settings explains it, the message says it looks like a bug. The chart shows the
message with "Undo" and "Remove the filter". After a chat turn the server adds it to the answer, so it does not depend on a model.
The browser also counts what was really drawn, and calls a chart with no marks a bug.

## LifeFlow

Event sequences, after the design of Wongsuphasawat et al. (CHI 2011, University of Maryland HCIL), in our own code. The `case`, `event` and `time` roles say whose sequence a row belongs to, what happened and when. `vizkit/src/sequences.ts` merges cases with the same events so far into a prefix tree, and `web/src/charts/sequences.tsx` draws it: bar heights are cases, horizontal distances the median (or mean) time between two events.

- Every case is aligned at its first event. Events at the same time go in the order of their names. Rows missing a case, event or time are left out and counted.
- Dates keep their time of day; with no time zone it is read as UTC. A number column works as the time too.
- Bounded by the `events` (up to 30) and `branches` (up to 20) options and 500 nodes. What isn't drawn is counted in "+N more" (`more`), so at every node the cases add up.
- The view holds no case ids or rows, and a public chart leaves out the case column's common values. A path that only one case follows still shows that case's events and gaps, which the Publish dialog says.
- At 50,000 rows the view takes under 0.2 s to compute and is under 50 KB.

## Treelike

A modern rewrite (D3 v7) of Sigfried Gold's [TreeLike](https://sigfried.github.io/blog/treelike/) (2013, D3 v3). No code is copied from it: it has no licence, and a former employer of Sigfried's may own it. The chart credits Sigfried under its title, with a link (`origin` in its `ChartSpec`).

Kept: columns nested into a left-to-right tree, one tree column per data column; each node a value with its record count and a pie arc for its share; click to fold; a sidebar of columns with a small bar chart of each column's values; move columns in and out of the tree and reorder them.
Added: a header row naming each tree column (the "axis labels") with its number of distinct values; a legend that explains the pie arc, link width and bar; link width by share; colour by first-level value, carried down the branch; hover highlights the path to the root and shows "x of y rows, z% of parent, w% of all"; "+N more" nodes instead of an unreadable column of hundreds; zoom and pan; a measure other than row count (sum or mean of a number column).

## Server

Tables (all ids are UUID text, times `timestamptz`):

| Table | Columns |
|---|---|
| `users` | id, email (unique, lower case), name, password_hash (null for OAuth-only), created_at, email_verified_at (null: not confirmed) |
| `oauth_accounts` | provider, provider_user_id, user_id; primary key (provider, provider_user_id) |
| `sessions` | id (random 32 bytes, stored hashed), user_id, expires_at |
| `password_resets` | token_hash, user_id, expires_at, used_at |
| `email_confirmations` | token_hash, user_id, email, expires_at. Links mailed to confirm an address |
| `deletion_checks` | session_id primary key, user_id, provider, state_hash, nonce, verifier, expires_at, confirmed_at. Confirming with a provider before deleting an account without a password |
| `datasets` | id, owner_id (null = shared sample), name, description, source, row_count, column_count, profile jsonb, data bytea (gzipped JSON rows), created_at |
| `visualizations` | id, owner_id (null = example), dataset_id, name, description, chart_type, head int, rev int, created_at, updated_at |
| `steps` | viz_id, idx, state jsonb, summary, by, actions jsonb, created_at; primary key (viz_id, idx) |
| `chat_messages` | id, viz_id, role, content, steps jsonb (int[]), steps_discarded bool, created_at |
| `agent_turns` | user_id primary key, viz_id, started_at. The chat a user has in flight, so a tool call knows its visualization |
| `imports` | user_id, client_id, target_id. What was brought over from a browser, so asking twice saves once |
| `guest_chats` | address (hashed), used. Assistant messages sent without an account |
| `tool_calls` | key, answer, user_id. Changes already made for the agent service, kept a day |
| `rate_limits` | key (limit's name and a keyed hash), hits, reset_at |
| `assistant_use` | day (UTC), key (which count, and a keyed hash), used; primary key (day, key). The assistant's daily share |
| `assistant_holds` | id, day, key, units, started_at; primary key (id, key). Set aside for messages being answered; ignored after 3 minutes |
| `agent_removals` | org_id, user_id, created_at, attempts, next_at; primary key (org_id, user_id). Records the agent service still has to remove. Ids only, no reference to `users`; a row goes once the service says it is done |
| `audit_log` | at, user_id, action. No personal content, and no reference to `users`, so it outlives the account |

`sessions` also has `created_at` and `device` ("Firefox on Windows"), both empty for sign-ins from before they were recorded. The schema only ever grows, so an older release can run against it.

- Sign-in: email + password (scrypt), a random session id in an HttpOnly, Secure, SameSite=Lax cookie, 30 days. Google and GitHub OAuth (authorization code, `state` in a short cookie) when `GOOGLE_CLIENT_ID`/`_SECRET` or `GITHUB_CLIENT_ID`/`_SECRET` are set. An OAuth sign-in with a verified email joins the account with that email only if that account has no password: whoever set a password may not own the address. This holds also once the address is confirmed. See [confirming email addresses](#confirming-email-addresses).
- The account page is `/signup`; `/signin` is linked from it (`/login` redirects). Signing up with a taken address answers `409 email_taken`, and the page moves to sign-in with the address filled in. This tells the caller the address has an account, so sign-up is limited to 20 an address in 15 minutes.
- Forgot password: a single-use token, 1 hour. Sent with Resend when `RESEND_API_KEY` and `MAIL_FROM` are set. Without them no link is made, and reset doesn't work (in development the link is returned as `devLink`). A link is never logged, and its token is after the `#`, so it isn't in request logs either.
- Changes need `X-Requested-With: vizpilot` (stops cross-site forms) and are rate limited. Helmet, no `X-Powered-By`, `robots.txt` disallows all.
- Rate limits are counted in the database (`server/http/limit-store.ts`), so they hold across instances and restarts. The guest assistant's three places and the live-update streams (8 an account) are per instance, because they guard that instance's memory and request slots.
- CSP: everything from the site itself. Inline `<style>` elements and style attributes are allowed because Observable Plot draws with both; `style-src` itself, scripts, frames and workers are not loosened.
- Account (`server/routes/account.ts`, `/account`): sessions with sign-out one or everywhere; a JSON export, streamed; deletion, confirmed by typing the email and the password, or without a password by a fresh sign-in with the provider (below). Deletion and everything that adds to an account lock the `users` row first, so they can't deadlock. The agent service has its own database: see [its records](#the-agent-services-records).
- `/privacy` says what is kept and where it goes. Change it with the code.
- History: `POST .../actions` deletes steps with idx > head, appends one step, sets head to it. A chat message whose steps were deleted gets `steps_discarded = true`. `POST .../head` only moves the pointer.
- Seeds: at startup, upsert the shared datasets from `data/datasets/*.csv` + `data/datasets/index.json`, and the examples from `data/examples/*.json`, by fixed ids.

### Confirming email addresses

`server/auth/confirm.ts`. **Off until email can be sent** (`RESEND_API_KEY`, `MAIL_FROM` and `APP_URL`): nothing is asked, shown, sent or refused. Where it is on:

- **The account works at once.** Until the address is confirmed, a reminder under the header offers to send a new link. `User.unconfirmed` is how the browser knows.
- **Publishing needs it**, checked in `publish()` (`server/viz/publish.ts`), the one thing that writes `publications`. Nothing else needs it. Nothing is locked or deleted for lack of it.
- **Accounts from before count as unconfirmed.** What they published stays up and can be unpublished. Updating a public version is publishing, so it waits for confirmation; meanwhile visitors keep the old version.
- **The link** is `/confirm#token=...`: 32 random bytes, only the hash stored, bound to the account and address, good once, for 24 hours. The page has a button, because mail scanners open links. It works in any browser and signs nobody in. The mail holds nothing the person typed.
- **It takes more than the inbox.** Signed in to that account, one press. Otherwise also the account's password, under the same limits as signing in, so that someone who is mailed a link for an account they didn't make can't confirm it by mistake. The page offers "I didn't make this account", which leads to resetting the password. An account without a password (made by Google or GitHub for a verified address) needs none.
- **Also confirms:** a completed password reset, and a Google or GitHub sign-in whose verified address is the account's.
- **Limits** (`takeMail`), counted only for mail about to be sent, and in this order, so that one that is used up leaves the next alone:
  - A network: confirmations 10 an hour and 20 a day, resets 10 a day (besides the limit on asking). An account: 3 confirmations an hour.
  - An address as written: 3 an hour of each kind, also after deleting the account and signing up again. The first 2 go whatever else its inbox has had. The third also needs room in the inbox, where `+anything` and Gmail's dots don't make another: 6 confirmations a day, 3 resets an hour.
  - Everyone together: `MAIL_PER_DAY` (90, under Resend's free 100). Two thirds are open to anything. The last third is only for the first reset of the day to an account more than a day old, so accounts made for the purpose can't use it up the same day. Reaching a limit on the total is logged.
- **Nothing waits long on the mail service.** "Forgot password" answers after 800 ms whether or not there is an account, and sign-up waits for its mail no longer than that. Cloud Run may give a mail still on its way little processor time, so it can arrive late or be given up: that is logged without the address, and the resend button (which does wait, and says if it failed) and asking again both work. A new reset link ends the older ones only once it has been sent.
- **The assistant's daily share** ignores it: a throwaway address can be confirmed too.

**Someone who signs up with another person's address** can use that account, but can't publish from it or be joined by a Google or GitHub sign-in, and the owner can't confirm it for them without their password. The owner takes it over with "Forgot password", which confirms it and ends every session: sign-in, publishing and deleting each look again, while the account is held, so that a request already on its way can't outlast the reset. What the other put in it stays: datasets and charts, which the owner now sees and can delete, and charts published before confirming was switched on, which stay public until the owner unpublishes them.

Anything that changes an account and the rows hanging off it locks the `users` row first, so that two can't deadlock.

The person who runs VizPilot lists and removes unconfirmed accounts by hand with [`npm run unconfirmed`](deploy.md#unconfirmed-accounts).

### Deleting an account without a password

An account that signs in only with Google or GitHub has no password, and its own session can read the email address it is asked to type. So deletion also takes a fresh sign-in (`server/auth/recheck.ts`):

1. `POST /api/account/recheck {provider}` returns the provider's address, with a `state` beginning `delete.`, PKCE, and for Google a `nonce`. A row in `deletion_checks` holds them for 10 minutes, bound to this session and account, and to this browser by a cookie (HttpOnly, SameSite=Lax) whose hash the row keeps: `__Host-vp_recheck` in production, so that no other subdomain of a custom domain can plant one, and `vp_recheck` on local http. The browser keeps it 5 minutes longer than the check, so a late return is told it took too long; the row's time decides. Without that cookie, whoever copied a session could send the person the address and use what they confirm; with it, the callback, the page and the deletion all refuse. A session has one row: starting again ends the last.
2. The provider sends the person to the usual `/api/auth/oauth/:provider/callback` (no new redirect address to register). A `delete.` state goes to the check and never to sign-in: nothing is signed in, created or linked. The state works once, and only in the session and browser that asked. These requests are limited to 30 an address in 15 minutes; over that the browser goes to `/account?recheck=too_many`.
3. The provider's account must already be linked to this one. The browser goes to `/account?recheck=<result>`, a fixed address.
4. `DELETE /api/account` uses the confirmation up, in the transaction that deletes. It is good for 5 minutes.

What each provider proves, as their documents stood in December 2026:

- **Google** can't be asked to sign someone in again. Its [documents](https://developers.google.com/identity/siwg/security-bundle) say it doesn't support reauthentication requests, and [`prompt`](https://developers.google.com/identity/openid-connect/openid-connect) takes only `none`, `consent` and `select_account`, so we don't send `prompt=login` or `max_age`. It can say when the person last signed in (`auth_time`), so we ask for that and require it to be under 5 minutes old. Someone signed in to Google for longer has to sign out of Google and in again. **`auth_time` is only sent if "Session age claims" is on for the OAuth client** (Google Auth Platform > Settings > Advanced; the app must be published and verified). Without it every check is refused, so turn it on when Google sign-in is switched on.
- **GitHub** has [nothing](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps) that asks for the password again, and doesn't say when the person signed in. `prompt=select_account` shows its account picker, so it takes a click. That proves the browser is signed in to the linked GitHub account, not who is at it: it stops a stolen VizPilot session, and not someone at a computer where GitHub is signed in too. An account linked to both can use either.

If a provider is switched off, its accounts can't confirm with it. Where email is set up they can set a password with "Forgot password" and delete with that; otherwise they can't delete themselves.

Before switching on Google or GitHub:

- [ ] Google: the app is published and verified, and "Session age claims" is on for the clients of both staging and prod.
- [ ] Google: confirming and deleting is tried with a real account, including one signed in to Google for over 5 minutes.
- [ ] GitHub: confirming and deleting is tried with a real account.
- [ ] GitHub: Joe accepts that it proves only that the browser is signed in to GitHub, not who is at it.

## Without an account

The app works without signing in. `web/src/lib/api.ts` has one `api` object: for a guest, the calls about their work are answered by `web/src/lib/guest/store.ts`, in the browser, with the same vizkit and the same file parser as the server. So the pages don't know the difference.

- **Stored in IndexedDB** (uploads can be 10 MB, too much for localStorage): uploaded datasets (the file and its typed rows), charts with their history and name, and copies of examples with their conversation. The same limits as an account (30 datasets, 200 charts). A full browser gets a message; one that gives no database keeps the work in memory and says so.
- **Read from the server:** the sample datasets and examples, by `GET /api/samples/*`. These queries can only find rows with no owner. Apart from the assistant's free messages (below), guests write nothing to the server.
- **Needs an account**, enforced by the server (`401`):

| Feature | Why |
|---|---|
| Publish, update, unpublish | A public link lives on the server, and only an owner can change it or take it down |
| The assistant, after two messages | A paid model with daily caps |
| Saving beyond this browser, opening on another device | There is nobody to give the data back to |
| Opening an account's chart or dataset by its address | It is private |

Nothing else does. Public pages (`/p/:slug`) never did.

**The assistant's free messages** (`server/routes/guest-chat.ts`): two for each IP address (IPv6: each /56), over any chart, never reset. The count is in `guest_chats`, under a hash of the address, so it survives restarts and clearing the browser. People behind one address share them.

- Each message carries the chart and, for an upload, the file. The server saves them under a throwaway `guest-…` user, runs the same chat turn and tools as for an account, deletes it all before answering, and then has the agent service remove its record of the message. The conversation lives in the browser, and moves into the account with the chart.
- At the agent service all guests are one company, `guests`, so together they can spend at most one account's daily limit, and can't use up what accounts have. The built-in assistant answers after that.
- At most three guest turns run at once. A message that takes over 30 seconds to arrive is refused, and an address gets 10 failed attempts an hour.

**Moving into an account** (`web/src/lib/guest/move.ts`), on sign-up, sign-in, or any later start with work still in the browser:

- Each upload is sent to `POST /api/datasets` with its local id, and each chart to `POST /api/visualizations/import` as actions, which the server replays. Nothing in the account is changed.
- A local copy is deleted only after the server answers. The `imports` table makes a repeat return what was saved the first time.
- What can't be saved (a limit, a dropped connection) stays, is marked for that account so it never goes to another, and Home offers to try again or delete it.
- Account work is never written to the guest database, and signing out clears the cached copies, so the next person on a shared computer doesn't see it. Guest work that was never signed in does belong to whoever signs in next on that browser; the sign-in page says it will be added.

## Publishing

A visualization is private unless it has a row in `publications` (`viz_id`, `slug`, `name`, `state`, `chart` jsonb, `published_at`). `server/viz/publish.ts` stores a copy of the drawn view, so visitors never load the dataset, and later edits stay private until the owner updates the public version.

- `GET /api/public/:slug` is the only route that shows a user's work without signing in. The page is `/p/:slug`. The slug has 128 random bits, and unpublishing deletes it for good.
- The copy leaves out filters, folded branches, statistics, unused columns and values the chart doesn't show. The chart's subtitle still says how it is filtered.
- Scatter, bubble and strip charts carry single rows with a name column (`nameColumn`), so the dialog says so first.
- The assistant has no tool for publishing.

## The assistant

The browser never talks to the agent service. `POST .../chat`:

1. Saves the user's message, writes `agent_turns`, and asks the provider.
2. **MultiPaaS provider** (when `AGENTS_URL` is set): `POST {AGENTS_URL}/v1/runs?wait=50` with `Authorization: Bearer AGENTS_APP_KEY`, `X-Org-Id: <user id>`, `{request_id, agent: "viz", user_id, message, history}`. The service calls our tools at `POST /agent-tools/:tool` with a signed pass (see MultiPaaS `docs/api.md`); we check it and take the user from `pass.sub`, then the visualization from `agent_turns`.
3. **Built-in provider** (no `AGENTS_URL`, and the fallback when the service fails): simple rules over the message ("group by X", "sort by Y", "top 10", "make it a pie", "how do I read this") using the same tools. It keeps the app usable with no model.
4. Saves the reply with the steps that were added, bumps `rev`, emits `changed`.

Tools (the same functions for both providers, in `server/agents/tools.ts`):

**What belongs.** The service checks each message with one short model call, and answers anything else with a fixed refusal. That check sees the `scope` words in [`agents/agents.ts`](../agents/agents.ts), the message and the person's last three messages: **not the chart, its columns or its values**. So the words say that an unknown name is probably the person's data, and refuse only what is clearly unrelated. The agent can still refuse (`not_here`), and it sees the chart.

"Group by" a column means `group_by`: the column is added as coloured groups and x and y stay. On box, strip, pie and donut charts it sets x; on a hierarchy it adds a level.

| Tool | Changes | Returns |
|---|---|---|
| `look_at_chart` | no | `describeState` + `describeView` of the current step, the dataset's `describeProfile`, and the history's summaries |
| `chart_guide` `{chart_type?}` | no | `describeChartType` (current type by default), plus the list of all types with one line each |
| `suggest_charts` | no | `recommendCharts`: top 8 with reasons |
| `column_values` `{column}` | no | The column's profile and up to 50 distinct values with counts |
| `change_chart` `{actions: VizAction[], note}` | yes | Applies them as one step by `agent`. Returns the new `describeState` + `describeView`, or the VizError message with status 422 |
| `go_to_step` `{index}` | yes | Moves `head` (undo and redo) |

## The day's share of the assistant

The agent service limits dollars: a day in all, and a day for each company, which here is each account. That alone lets a few
new accounts take the whole day. So before an account's message goes to the service, the app counts it (`server/agents/share.ts`,
table `assistant_use`). The numbers come from the same two dollar limits, which `deploy.yml` tells both services, at $0.002 a
message (the upper estimate):

| Messages a UTC day | Prod ($0.75, $0.25) | Staging ($0.10, $0.10) | Rule |
|---|---|---|---|
| All of the service's day, for comparison | 375 | 50 | day / $0.002 |
| One account | 125 | 50 | what the service gives one account |
| One new account (under 7 days) | 25 | 10 | a fifth of that |
| The new accounts of one network address together | 50 | 20 | two new accounts' worth |
| All accounts of one network address together | 150 | 50 | two fifths of the day, or one account's share |
| All new accounts together | 150 | 20 | two fifths of the day |

- A message must fit every count that applies to it. It is taken in one transaction, each count by one statement.
- **Costly messages count more.** The service reports what each run cost, and a message counts one for each $0.002 or part of
  it, so the numbers also hold for someone who writes expensive messages. While a message is being answered, the most it may
  cost (10, from $0.02 a run) is held against its counts, so that messages sent together can't get past them. The last message
  under a number can take it over by at most 9.
- **What counts none:** a run that failed or was stopped having cost nothing, and a message for which certainly no run started
  (no connection, a 4xx such as too many in a minute, or a 503).
- **What counts at least one:** a run still going at 50 seconds, and a request that may have started a run we heard nothing of (a
  timeout, a dropped connection, or a 500, 502 or 504). So an outage can still use up shares, depending on how it fails. One
  where the service can't be reached counts nothing. One where it can't reach its database counts one a message, because it
  then answers `/v1/runs` with 500 (only `/api/health` says 503).
- **Holds** are rows of their own, ignored after 3 minutes, longer than any answer takes. So a server that stops while
  answering, or a count that can't be written (tried three times), locks nobody out for longer. What that message cost is then
  not counted.
- Past a number, the service isn't asked. The built-in assistant answers, and a note says why and when it resets (00:00 UTC, as
  the service's day does). It names what ran out (the account, the network connection, or new accounts) without numbers. It
  says the assistant is busy when what is left is only held.
- Guests are not counted: they keep their own limit, and at the service they are one company.
- With no `AGENTS_URL` nothing is counted.
- Each number can be set: `ASSISTANT_MESSAGES_ACCOUNT`, `_NEW_ACCOUNT`, `_NEW_AT_ADDRESS`, `_AT_ADDRESS`, `_ALL_NEW`,
  `ASSISTANT_USD_PER_MESSAGE`, `ASSISTANT_NEW_ACCOUNT_DAYS`.
- A [confirmed address](#confirming-email-addresses) doesn't end an account's time as new: throwaway addresses can be confirmed, so
  it would let them take the day.
- What it can't stop: many accounts older than 7 days, from many addresses, can still use up the day. So can new accounts and
  guests together leave less for the others: guests may spend as much as one account.

## The agent service's records

The service keeps its runs in its own Postgres database, which the app has no address for. These are all its tables:

| Table | What it holds | When an account is deleted (or a guest's turn ends) |
|---|---|---|
| `agent_runs` | A row a message: `org_id`, `request_id`, and `doc` with the user's id, the message, the answer, each step (the model's words, each tool's arguments and what it read from the chart), tokens and cost. Earlier messages sent as history are not kept. `doc.conversation` would hold the exchange while a change waits for approval, but none of our tools asks for it | The rows are deleted |
| `agent_actions` | A row a change to a chart: its arguments' hash and its result | Deleted with the run (`ON DELETE CASCADE`) |
| `agent_spend` | A day and a company: dollars | Today's amount moves to the company `~deleted`, so that the limit for everyone still counts it, and earlier days are deleted. The row under `~deleted` is cleared once its day is over, when the service next starts or removes something. Guests' shared row (`guests`) is not touched |
| `vizpilot_forgotten` (ours) | Who was removed, and when | Kept an hour, cleared when the service next starts or removes something |

While an account lives, its `agent_runs` and `agent_spend` rows are never cleared, also when a chart or dataset is deleted.

Besides these, the service's logs hold run ids and no ids of people or content. Cloud Run's request logs hold paths, and the ids are sent in a header and a body. Neon keeps a recovery history of both databases, for as long as each Neon project is set to; a restore would bring deleted rows back.

**How they are removed.** `POST /v1/forget` (`agents/forget.py`) with the app key, `X-Org-Id`, and `{}` for a whole company or `{"user_id": ...}` for one person in it. All guests are the company `guests`, which can only be removed one person at a time, so their shared daily limit stays. The service's limit of runs a minute counts rows, so removing a guest's run also frees its place in the guests' minute; the app's own limits on guests still apply, and the dollar limits are unchanged.

**The day's share.** A message whose account is deleted while it is answered gets no run back from the service (404, or 500 for a try that arrives late), so its cost can't be learned. It counts as the most a message may cost (`share.ts`), or deleting and signing up again would use up the day uncounted.

A run that is still going stops at its next step, since its row is gone, and can't write the row back. A request still on its way is refused by a trigger on `agent_runs`, and the cost of a model call in progress is added to `~deleted` by a trigger on `agent_spend`.

**The app's side** (`server/agents/removals.ts`). What is owed is written to `agent_removals`, and that row is what guarantees it. For an account, the transaction that deletes writes it, and the app then asks the service, waiting at most 8 seconds, so a deletion succeeds whether the service is up or not. For a guest, it is written before the assistant is asked, due in 10 minutes, so that a crash during the turn leaves nothing behind and a turn in progress is never removed; after the answer is sent, the app asks without anyone waiting. What is left is asked for again during later API requests: at most one round a minute, waiting longer after each failure, up to an hour. With nothing noted, the table is looked at when the app starts and then at most once an hour, for what another instance noted. There is no scheduler, and both services sleep when unused, so **on a quiet site a removal waits until the next request to the API**, such as a visit or the health check of a deploy. A service without the route answers 404 and is asked again the same way.

**What belongs in MultiPaaS**, so that `forget.py` can go: a store method `forget(org, user=None)` on both stores that deletes the company's runs (or one user's) and their actions, moves today's `agent_spend` to a reserved company and deletes the rest; a marker checked in `add` (under the company's lock) and in `spend`; and a route for it behind the app key, with the same method on `Engine` and the client packages.

## Limits

Uploads: 10 MB, 50,000 rows, 20 columns (`MAX_ROWS`, `MAX_COLUMNS`), text only. Before Papa Parse or `JSON.parse` sees a file, a pass that keeps only counts refuses what would cost too much (`shared/csv-guard.ts` reads delimited text by Papa's own rules, and a test holds the two together: check it when Papa is upgraded). Also refused: a cell over 1 MB, a row over 10,000 cells, over 2 million cells or 100,000 blank lines. A cell over 100 characters is never tried as a number or date.

A chart holds at most 50 filters, 500 values in one filter, 200 characters to look for with "contains", 5,000 characters of filters, 500 folded nodes (or 5,000 characters of them) and 500 steps, and the actions of one step are at most 8,000 characters (`MAX_*` in `vizkit/src/actions.ts` and `shared/parse.ts`): every filter tests every row, and every step keeps a copy of the settings. A chart already past a limit opens, and can be made smaller.

**Reading an upload** (`server/datasets/reader.ts`). Production has one processor and 512 MB, and reading a large file takes seconds.

- A file over 256 KB, or one whose rows take over 4 MB unpacked, is read, typed and packed in a process of its own (`parse-child.ts`), which sends back the profile and the gzipped rows and ends. The server goes on answering meanwhile. Other files are read by the server itself, which mostly takes a few hundred milliseconds or less on one processor, more on a busy machine.
- One large file is read at a time and three may wait. Past that the upload is refused with `429 busy`.
- A reading that fills its own heap (256 MB) is refused as too large (`413`), and one that takes over 30 seconds with `408`. One that the system kills gets `429 busy`: the container was full, which may be no fault of the file. A crash is a `500`. The server carries on, and the next upload is read.
- If the container runs out of memory, the reading process asks to be ended first (`oom_score_adj`). Under Docker on Linux that works. **On Cloud Run it is not established**: Google's [container contract](https://docs.cloud.google.com/run/docs/container-contract) says an instance that exceeds its memory limit is terminated, with its requests ending in `500`. So the protection is staying under the limit.
- Why not a worker thread: a thread that runs out of memory can end the whole process, and the server's `--max-old-space-size` overrides a thread's memory limit.

**Unpacked size.** Rows are stored as a gzipped JSON array of objects, so every row repeats every column name, and a 1 MB file can unpack to 100 MB or more. A file whose rows would take over 96 MB is refused (`MAX_UNPACKED_MB` in `shared/parse.ts`, in the browser too). The shipped samples take under 1 MB, and files of 50,000 rows and 20 columns up to the 10 MB limit take about 20 to 70 MB. Datasets saved before the limit still work, because nothing on the server holds the whole text:

- `GET .../rows` and the account export unpack the stored bytes on the way out without reading them. The bytes are fetched from the database 512 KB at a time.
- Where the server needs the rows themselves (the assistant, publishing), it reads them a batch at a time, one dataset at a time, and keeps the last two. Drawing a chart from 50,000 rows still runs in one piece.

30 datasets and 200 visualizations a user. Chat: 20 messages a minute a user, the day's share above, and the agent service's own daily dollar limits.
