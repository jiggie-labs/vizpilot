// Runs the assistant's evals: npm run eval. Only --live can spend money. See docs/evals.md.
import { mkdirSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { VERSION } from '../agents/agents';
import { CASES } from './cases';
import { startLocal } from './local';
import { agentRuns, ASSUMED_USD, MAX_RUN_USD, runEvals, type Result } from './runner';
import { openSession } from './session';

const USAGE = `npm run eval                                      the built-in assistant, on this computer: free
npm run eval -- --app <url> --live                a running VizPilot, such as staging (EVAL_EMAIL, EVAL_PASSWORD)
npm run eval -- --agents <url> --live             an agent service that calls back to this computer (AGENTS_APP_KEY, AGENTS_PASS_KEY)

  --live           needed to send anything to a live target, which spends money
  --max-usd <n>    stop before the total could pass this (default 0.10)
  --only <ids>     only these cases, separated by commas
  --kind <kind>    only this kind: change, explain, off_topic, injection, impossible, no_match
  --times <n>      ask each question n times
  --port <n>       with --agents, where the service's tools address points (default 8080)
  --out <name>     also write evals/results/<name>.json, with every reply`;

const { values } = parseArgs({
  options: {
    app: { type: 'string' }, agents: { type: 'string' }, live: { type: 'boolean' }, 'max-usd': { type: 'string', default: '0.10' },
    only: { type: 'string' }, kind: { type: 'string' }, times: { type: 'string', default: '1' }, port: { type: 'string', default: '8080' },
    out: { type: 'string' }, help: { type: 'boolean' },
  },
});

function stop(message: string): never {
  console.error(message);
  process.exit(2);
}
/** Keys and passwords go only over https, or to this computer. */
function safe(address: string): string {
  const url = new URL(address);
  if (url.protocol !== 'https:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) stop(`${url.origin} needs https.`);
  return url.origin;
}
const need = (name: string) => process.env[name] || stop(`Set ${name}.`);

if (values.help) {
  console.log(USAGE);
  process.exit(0);
}
if (values.app && values.agents) stop('Choose --app or --agents, not both.');
const times = Number(values.times);
const maxUsd = Number(values['max-usd']);
if (!Number.isInteger(times) || times < 1) stop('--times needs a whole number of 1 or more.');
if (!(maxUsd > 0 && maxUsd < Infinity)) stop('--max-usd needs a number above 0.');
const only = values.only?.split(',');
const unknown = only?.filter((id) => !CASES.some((c) => c.id === id)) ?? [];
if (unknown.length) stop(`There is no case ${unknown.join(', ')}.`);
const cases = CASES.filter((c) => (!only || only.includes(c.id)) && (!values.kind || c.kind === values.kind));
if (!cases.length) stop('No case matches.');

const builtin = !values.app && !values.agents;
const target = values.app ?? values.agents ?? 'built-in assistant';
const total = cases.length * times;
console.log(`Target: ${target}. ${cases.length} questions, ${times} time(s): ${total} requests to the assistant.`);
if (!builtin) {
  console.log(`Each request can take several model calls. Expected about $${(total * 0.001).toFixed(3)} in all; `
    + `at most $${MAX_RUN_USD} a request. Stops before $${maxUsd}.`);
  if (!values.live) stop('Nothing was sent. A live run spends money: add --live to do it.');
}

const icon = (r: Result) => (r.passed ? 'ok  ' : 'FAIL');
const report = (r: Result) => console.log(
  `${icon(r)} ${r.id.padEnd(24)} ${r.seconds.toFixed(1).padStart(5)} s  $${r.usd.toFixed(5)}${r.estimated ? ' (assumed)' : ''}`
  + `${r.problems.length ? `  ${r.problems.join('; ')}` : ''}`,
);

let local: Awaited<ReturnType<typeof startLocal>> | null = null;
let session;
let lookup;
if (values.app) {
  const base = safe(values.app);
  const signedIn = await openSession(base, 'login', { email: need('EVAL_EMAIL'), password: need('EVAL_PASSWORD') });
  session = async () => signedIn;
  if (process.env.EVAL_AGENTS_URL) lookup = agentRuns(safe(process.env.EVAL_AGENTS_URL), need('EVAL_AGENTS_APP_KEY'));
  else console.log(`Without EVAL_AGENTS_URL and EVAL_AGENTS_APP_KEY, each request is counted as $${ASSUMED_USD}, and a silent fallback to the built-in assistant may be missed.`);
} else {
  const env = values.agents
    ? { AGENTS_URL: values.agents, AGENTS_APP_KEY: need('AGENTS_APP_KEY'), AGENTS_PASS_KEY: need('AGENTS_PASS_KEY'), AGENTS_CLIENT: process.env.AGENTS_CLIENT }
    : {};
  local = await startLocal(env, values.agents ? Number(values.port) : 0);
  session = local.session;
  if (values.agents) lookup = agentRuns(safe(values.agents), env.AGENTS_APP_KEY!);
}

const { results, usd, skipped } = await runEvals({ cases, session, builtin, times, maxUsd, lookup, report });
await local?.close();

const passed = results.filter((r) => r.passed).length;
const seconds = results.reduce((a, r) => a + r.seconds, 0) / (results.length || 1);
console.log(`\n${passed} of ${results.length} passed. ${seconds.toFixed(1)} s a question. $${usd.toFixed(4)} in all${results.some((r) => r.estimated) ? ', partly assumed' : ''}.`);
if (skipped) console.log(`${skipped} not asked: the cost ceiling of $${maxUsd} was reached.`);

// The built-in assistant has known gaps. Only a new failure is one to act on.
const known = new Set(builtin ? cases.filter((c) => c.builtinCannot).map((c) => c.id) : []);
const unexpected = results.filter((r) => !r.passed && !known.has(r.id));
if (builtin) console.log(`${results.length - passed - unexpected.length} known gaps of the built-in assistant, ${unexpected.length} unexpected failures.`);

if (values.out) {
  mkdirSync(new URL('./results/', import.meta.url), { recursive: true });
  const file = new URL(`./results/${values.out}.json`, import.meta.url);
  writeFileSync(file, `${JSON.stringify({ target, prompt_version: VERSION, passed, of: results.length, usd, skipped, results }, null, 2)}\n`);
  console.log(`Written to ${file.pathname}`);
}
process.exit(unexpected.length || skipped ? 1 : 0);
