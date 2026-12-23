import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import request from 'supertest';
import type { AgentProvider } from '../server/agents/provider';
import { createApp } from '../server/app';
import { loadConfig, type Config } from '../server/config';
import { createDb } from '../server/db';
import { migrate } from '../server/db/migrate';
import { seed } from '../server/seed';

export const PASSWORD = 'correct-horse-battery';

export const SALES = `region,product,units,price
North,Apples,10,1.5
North,Pears,7,2
South,Apples,3,1.6
South,Pears,12,2.1
East,Apples,8,1.4
East,Plums,5,3
West,Plums,9,2.9
West,Apples,4,1.5
`;

/** A small data folder of our own, so that these tests don't depend on the shipped samples. */
export async function fixtures(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'vizpilot-'));
  await mkdir(path.join(dir, 'datasets'));
  await mkdir(path.join(dir, 'examples'));
  await writeFile(path.join(dir, 'datasets/sales.csv'), SALES);
  await writeFile(path.join(dir, 'datasets/index.json'), JSON.stringify([
    { id: 'ds-sales', file: 'sales.csv', name: 'Sales', description: 'Made-up sales', source: 'us', license: 'CC0' },
  ]));
  await writeFile(path.join(dir, 'examples/sales.json'), JSON.stringify({
    id: 'ex-sales', name: 'Sales by region', description: 'An example.', datasetId: 'ds-sales', chartType: 'bar',
    steps: [
      { by: 'agent', actions: [{ type: 'group_by', column: 'product' }], user: 'group by product', assistant: 'Grouped.' },
      { by: 'user', actions: [{ type: 'group_by', column: 'no such column' }] },
      { by: 'agent', actions: [], user: 'what is this?', assistant: 'Sales.' },
    ],
  }));
  return dir;
}

export async function setup(options: { config?: Partial<Config>; agents?: AgentProvider | null } = {}) {
  const db = await createDb();
  await migrate(db);
  await seed(db, await fixtures());
  const config = loadConfig({}, {
    appUrl: 'https://app.test',
    scryptCost: 2 ** 10,
    loginLimits: { perAddress: 1000, perLogin: 1000, windowMs: 60_000 },
    ...options.config,
  });
  return { db, config, app: createApp({ db, config, agents: options.agents }) };
}

export type App = Awaited<ReturnType<typeof setup>>['app'];

export function visitor(app: App, cookie = '') {
  const send = (method: 'get' | 'post' | 'patch' | 'delete', url: string, body?: object) => {
    const req = request(app)[method](url).set('X-Requested-With', 'vizpilot').set('Cookie', cookie);
    return body === undefined ? req : req.send(body);
  };
  return {
    cookie,
    get: (url: string) => send('get', url),
    post: (url: string, body: object = {}) => send('post', url, body),
    patch: (url: string, body: object) => send('patch', url, body),
    delete: (url: string) => send('delete', url),
    upload: (filename: string, data: Buffer | string, fields: Record<string, string> = {}) => {
      const req = request(app).post('/api/datasets').set('X-Requested-With', 'vizpilot').set('Cookie', cookie);
      for (const [k, v] of Object.entries(fields)) req.field(k, v);
      return req.attach('file', Buffer.from(data), filename);
    },
  };
}

export const cookieFrom = (res: request.Response) => String(res.headers['set-cookie']?.[0] ?? '').split(';')[0]!;

export async function signUp(app: App, email: string) {
  const res = await visitor(app).post('/api/auth/signup', { email, password: PASSWORD, name: 'Test' });
  if (res.status !== 200) throw new Error(`sign up failed: ${res.status} ${res.text}`);
  return { ...visitor(app, cookieFrom(res)), id: res.body.user.id as string };
}

export type Client = Awaited<ReturnType<typeof signUp>>;

/** A bar chart of the sample sales, owned by this user. */
export async function newViz(user: Client, chartType = 'bar') {
  const res = await user.post('/api/visualizations', { datasetId: 'ds-sales', chartType });
  if (res.status !== 200) throw new Error(`create failed: ${res.status} ${res.text}`);
  return res.body.visualization;
}
