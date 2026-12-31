# VizPilot

Shape charts of your own data by clicking, or by asking an assistant. Every change is a step in a saved history.

**Live:** https://vizpilot-358109219573.us-central1.run.app (the first visit after a quiet spell is slower)

**Staging:** https://vizpilot-staging-358109219573.us-central1.run.app. Merging to `main` deploys here. See [deploying](docs/deploy.md).

- Upload a CSV, TSV or JSON file (up to 50,000 rows and 20 columns), or start from a sample dataset.
- See which of 21 chart types fit it, and why.
- Change a chart with its controls or in the chat panel. The assistant can explain a chart ("how would I use this to...?") and change it. Its changes are the same actions as your clicks.
- A chart with nothing to draw says why (which filter leaves no rows, a column with no numbers, all zeros), and so does the assistant.
- Step back and forward through the history. One chain: going back and changing something drops the later steps.
- No account needed to try it: a guest's datasets, charts and history are saved in their browser. A guest gets two messages to the assistant for each IP address; more, and publishing, ask them to sign up or sign in, and their work moves into the account. See [what needs an account](docs/design.md#without-an-account).
- Charts are private. Publish one to get a link that anyone can open without an account: a read-only copy of the chart, never the dataset. Unpublish to switch the link off.
- Your account page: where you're signed in, sign out everywhere, download your data, delete the account (an account without a password first confirms with Google or GitHub). `/privacy` says what is kept.
- Includes LifeFlow for event sequences, after the [design](https://www.cs.umd.edu/projects/hcil/lifeflow) of Wongsuphasawat et al. at the University of Maryland's HCIL, in our own code.
- Includes Treelike, a rewrite of Sigfried Gold's [TreeLike](https://sigfried.github.io/blog/treelike/) with column headers, a legend and hover details.

## Run it

Needs Node 22. No database or keys needed: it uses an in-memory database and a built-in rule-based assistant.

```bash
npm install
npm run dev
```

Then open http://localhost:5173. You can use it straight away; to publish, or to chat beyond two messages, sign up with any email and a password of 8 or more characters.

```bash
npm test
npm run typecheck
npm run build && npm start
```

Browser tests: `npm run test:e2e` and `npm run test:assistant`. See [testing](docs/testing.md).

## Parts

| Folder | What |
|---|---|
| [`vizkit/`](vizkit/README.md) | The visualization library: chart types as data, actions, views, and descriptions for agents. No DOM |
| `server/` | Express API: sign-in, datasets, visualizations, history, chat, agent tools |
| `web/` | React app. Charts drawn with D3 and Observable Plot |
| [`evals/`](docs/evals.md) | Questions that test the assistant, and their runner: `npm run eval` |
| `agents/` | This app's copy of the [MultiPaaS](https://github.com/joeflack4/MultiPaaS) agent service |
| [`data/`](data/README.md) | Sample datasets and example visualizations, with sources and licences |

More: [design](docs/design.md), [testing](docs/testing.md), [deploying](docs/deploy.md), [evals](docs/evals.md), [open questions](docs/questions.md), [issues](https://github.com/jiggie-labs/vizpilot/issues).

## Known gaps

- "Forgot password" doesn't work until a mail service is set up ([issue #1](https://github.com/jiggie-labs/vizpilot/issues/1)). Email addresses aren't confirmed until then either; once they are, [publishing needs it](docs/design.md#confirming-email-addresses).
- Google and GitHub sign-in are built but switched off until their client ids are set.
- A guest's work is only as safe as the browser keeps it: clearing site data deletes it, and Safari may after a week without a visit.
- Signing up with a taken address says so, which tells anyone who tries that the address has an account. The attempts are rate limited.

## Licence

[GPL-3.0](LICENSE). The sample datasets have [their own licences](data/README.md).

## Issues

[Issues](https://github.com/jiggie-labs/vizpilot/issues). For Joe: the [board](https://jf4.dev/vizpilot-board), and the [private board](https://jf4.dev/vizpilot-private-board) with its [private repo](https://github.com/jiggie-labs/vizpilot-private) for security, accounts and hosting.
