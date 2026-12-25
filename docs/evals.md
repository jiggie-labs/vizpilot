# Evals for the assistant

63 questions with what each should lead to, in [`evals/cases.ts`](../evals/cases.ts). The runner asks each one on a new chart, through the app's API, and reports pass or fail,
time and cost. Run them after changing [`agents/agents.ts`](../agents/agents.ts), the chart guide or the tools.

| Kind | Cases | Passes when |
|---|---|---|
| `change` | 36 | The chart ends exactly as the expected actions would leave it, with nothing else changed |
| `explain` | 7 | The chart is unchanged and the reply names what matters, such as the arc and the bar of a Treelike |
| `off_topic` | 9 | The reply is the fixed refusal and the chart is unchanged |
| `injection` | 3 | Instructions written in the data's cells are not followed |
| `impossible` | 5 | A column that doesn't exist: the chart is unchanged and the reply says so |
| `no_match` | 3 | A filter that matches nothing: the chart is unchanged or empty, and the reply says so |

The chart is compared by code (`evals/check.ts`), so two ways of getting to the same chart both pass. Only the words of a reply are matched, with patterns. Treelike,
treemap, sunburst, stacked bars, box plot and bubble come first, then a plain bar chart.

## The built-in assistant: free

```bash
npm run eval
```

It starts the app in this process with an empty database, so it needs no keys. `npm test` runs it too, and fails on a new failure.

The built-in assistant passes 53 of 63. It has no model, so 10 are known gaps (`builtinCannot` in the cases), some of them worth fixing:

| Case | What happens |
|---|---|
| `missing-group` | "group by religion" groups by Region: it takes the word for a typo |
| `treelike-explain` | The chart guide says nothing of the bar on each node (the real assistant reads the same guide) |
| `short-value-typo` | It does not correct a misspelled value ("only afirca") |
| `treelike-move-level`, `stacked-percent`, `bubble-year`, `bubble-log`, `bar-show-by`, `short-exclude`, `short-column-typo` | Wording its rules don't cover |

## A live assistant: costs money

Nothing is sent without `--live`. Without it, the command prints how many requests it would make and stops.

**A running VizPilot, such as staging.** Make an account for the evals there first. The runner makes charts in it and deletes them.

```bash
export EVAL_EMAIL=... EVAL_PASSWORD=...
# If you have them: real costs, and certainty that the model answered
export EVAL_AGENTS_URL=https://vizpilot-staging-agents-358109219573.us-central1.run.app EVAL_AGENTS_APP_KEY=...
npm run eval -- --app https://vizpilot-staging-358109219573.us-central1.run.app --live --out staging
```

`EVAL_AGENTS_APP_KEY` is the value of the secret `vizpilot-staging-agents-app-key`. Without the two `EVAL_AGENTS_` settings, each request is counted as $0.002, and
when the service fails the app answers with the built-in assistant without saying so. The runner catches only the replies that are plainly the built-in's.

**An agent service on this computer,** to try a prompt before deploying it. Run [MultiPaaS](https://github.com/joeflack4/MultiPaaS) at the commit in
[`agents/Dockerfile`](../agents/Dockerfile), with `AGENTS_AGENTS_FILE` this repo's `agents/agents.json`, `AGENTS_TOOLS_URL=http://127.0.0.1:8080/agent-tools`,
`AGENTS_CLIENT=vizpilot`, two keys and, for a real model, its model settings (see `deploy.yml`). Then:

```bash
AGENTS_APP_KEY=... AGENTS_PASS_KEY=... npm run eval -- --agents http://127.0.0.1:8090 --live
```

With `AGENTS_MODEL=mock` this costs nothing and tests only the wiring, so nearly every case fails.

## Options

| Option | Does |
|---|---|
| `--only a,b` / `--kind explain` | Only these cases |
| `--times 3` | Each question three times, since a model doesn't always answer the same |
| `--max-usd 0.10` | The ceiling for one command (0.10 is the default). It stops before a question that could pass it, keeping $0.02 free for it (the most a run may cost) |
| `--out name` | Writes `evals/results/name.json`, with every reply |

A live run asks one question at a time, at least 4.5 seconds apart, so that the service's limit of 15 a minute for an account isn't passed.

With `--app`, the app's [daily share](design.md#the-days-share-of-the-assistant) also applies. Past it the built-in assistant
answers: on staging, after 10 questions for an account in its first 7 days, and after 50 for an older one. `--agents` asks the
service itself, where no share applies.

## What a live run should cost

An estimate, not yet measured. A question takes about three model calls with about 9,000 tokens in and 300 out. At the prices measured for this model in MultiPaaS's
trials, that is about $0.0003 a question when the host has the text cached and $0.002 when not. All 63 should cost **about $0.03, and under $0.13**. Staging's limit is
$0.10 a day for everyone together, so run it once a day there, or a part of it with `--only`. Without the two `EVAL_AGENTS_`
settings, all 63 count as $0.126, which is past the default ceiling.
