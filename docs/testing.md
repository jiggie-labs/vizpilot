# Testing

| Command | What | Needs |
|---|---|---|
| `npm test` | Unit and API tests | nothing |
| `npm run test:e2e` | Browser tests of the main flows, and every chart type in light and dark | `npm run build`, and once `npx playwright install chromium` |
| `npm run test:browsers` | Confirming an account deletion with a pretend provider, in Firefox and WebKit | `npm run build`, and once `npx playwright install firefox webkit` |
| `npm run test:assistant` | The assistant on six of the more complex charts | the same |

The browser tests start their own copy of the app (in-memory database, port 4173), a second one with pretend Google and
GitHub for confirming an account deletion (`e2e/oauth/`, port 4174), a third with email set up and a pretend mail service
(`e2e/email/`, port 4175) and the chart lab (port 5199). After a failure,
`npx playwright show-report` shows what happened, with screenshots.

Playwright's WebKit is Safari's engine, not Safari: it says nothing about Safari's tracking prevention, its private browsing, or an
iPhone. Try a real Safari on staging before switching a provider on.

"Has marks" means that the drawn chart holds bars, dots, tiles, lines or nodes with a size, inside the chart's box. No pixels are
compared. The chart lab test also saves a picture of every chart type into the report.

## When they run

[`.github/workflows/e2e.yml`](../.github/workflows/e2e.yml): the main flows on every push to `main` that changes more than docs (with `test:browsers`), and the assistant suite every Friday
at 13:23 UTC. "Actions > Browser tests > Run workflow" runs both. When a run fails, its report and screenshots are kept for 30 days as an
artifact of the run.

## The assistant suite and the real model

**By default it does not test the real model.** It runs a local copy of the app with the built-in rule-based assistant, which costs
nothing. That checks the path from a message to the chart, not how well a model understands people.

It can run against staging's real assistant instead. That spends money, so it is **off**, and turning it on takes these steps:

1. Make an account on staging by hand, for these tests only.
2. Add its email and password as the repository secrets `E2E_EMAIL` and `E2E_PASSWORD`.
3. For one run: tick "Ask staging's real model" on "Run workflow". For every Friday: set the repository variable
   `ASSISTANT_E2E_REAL_MODEL` to `true`.

From a computer: `ASSISTANT_REAL_MODEL=true E2E_BASE_URL=... E2E_EMAIL=... E2E_PASSWORD=... npm run test:assistant`.
Setting only some of these fails without sending anything.

One run sends 44 messages. Each may take several model calls, with a limit of $0.02 a message, and staging stops at $0.10 a day
(see [deploying](deploy.md)). **Past that limit the built-in assistant answers, and the tests can still pass.** So a green run does not
prove that the model answered: check the agent service's logs. The suite deletes the charts it made.

The app also has its own [daily share](design.md#the-days-share-of-the-assistant). On staging an account may send 10 messages in
its first 7 days and 50 after, so make the test account a week before you need the whole run, and run it at most once a day.
