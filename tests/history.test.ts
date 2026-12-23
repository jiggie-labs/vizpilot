import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { newViz, setup, signUp, type Client } from './helpers';

let t: Awaited<ReturnType<typeof setup>>;
let ann: Client;
beforeAll(async () => {
  t = await setup();
  ann = await signUp(t.app, 'ann@example.com');
});
afterAll(() => t.db.close());

const say = async (id: string, rev: number, message: string, user: Client = ann) => {
  const res = await user.post(`/api/visualizations/${id}/chat`, { rev, message });
  expect(res.status).toBe(200);
  return res.body;
};

describe('history', () => {
  it('keeps one chain: a change after going back cuts off the later steps', async () => {
    let viz = await newViz(ann);
    const v = `/api/visualizations/${viz.id}`;
    const act = async (action: object) => (viz = (await ann.post(`${v}/actions`, { rev: viz.rev, actions: [action] })).body.visualization);
    await act({ type: 'group_by', column: 'product' });
    viz = (await say(viz.id, viz.rev, 'top 3')).visualization;
    await act({ type: 'add_filter', filter: { column: 'region', op: 'in', value: ['North'] } });
    expect(viz).toMatchObject({ head: 3, stepCount: 4 });
    expect(viz.chat[1]).toMatchObject({ role: 'assistant', steps: [2], stepsDiscarded: false });

    viz = (await ann.post(`${v}/head`, { rev: viz.rev, head: 1 })).body.visualization;
    expect(viz).toMatchObject({ head: 1, stepCount: 4 });
    expect(viz.state).toEqual(viz.steps[1].state);

    await act({ type: 'set_limit', limit: 2 });
    expect(viz).toMatchObject({ head: 2, stepCount: 3 });
    expect(viz.steps.map((s: any) => s.index)).toEqual([0, 1, 2]);
    expect(viz.state.limit).toBe(2);
    expect(viz.chat[1].stepsDiscarded).toBe(true);
  });

  it('refuses a stale rev with the current visualization, and saves nothing for a bad action', async () => {
    const viz = await newViz(ann);
    const v = `/api/visualizations/${viz.id}`;
    const stale = await ann.post(`${v}/actions`, { rev: viz.rev - 1, actions: [{ type: 'group_by', column: 'product' }] });
    expect(stale.status).toBe(409);
    expect(stale.body.visualization.id).toBe(viz.id);
    const bad = await ann.post(`${v}/actions`, {
      rev: viz.rev, actions: [{ type: 'group_by', column: 'product' }, { type: 'group_by', column: 'nope' }],
    });
    expect(bad.status).toBe(400);
    expect(bad.body.error.message).toContain('nope');
    expect((await ann.get(v)).body.visualization.stepCount).toBe(1);
    expect((await ann.post(`${v}/head`, { rev: viz.rev, head: 5 })).status).toBe(400);
  });

  it('renames, and clears the chat but keeps the history', async () => {
    let viz = await newViz(ann);
    const v = `/api/visualizations/${viz.id}`;
    viz = (await say(viz.id, viz.rev, 'group by product')).visualization;
    expect((await ann.patch(v, { name: 'Renamed' })).body.visualization.name).toBe('Renamed');
    const cleared = (await ann.delete(`${v}/chat`)).body.visualization;
    expect(cleared).toMatchObject({ chat: [], stepCount: 2 });
  });
});

describe('the built-in assistant', () => {
  it('adds an agent step for "group by"', async () => {
    const viz = await newViz(ann);
    const { visualization, reply } = await say(viz.id, viz.rev, 'Please group by Product.');
    expect(visualization.steps[1]).toMatchObject({ by: 'agent', actions: [{ type: 'group_by', column: 'product' }] });
    expect(visualization.state.encoding.color).toBe('product');
    expect(visualization.rev).toBeGreaterThan(viz.rev);
    expect(reply).toMatchObject({ role: 'assistant', steps: [1] });
    expect(reply.content).toContain(visualization.steps[1].summary);
  });

  it.each([
    ['ungroup', (s: any) => s.encoding.color === undefined],
    ['sort by value ascending', (s: any) => s.sort.by === 'value' && s.sort.order === 'asc'],
    ['sort by region desc', (s: any) => s.sort.by === 'label' && s.sort.order === 'desc'],
    ['top 3', (s: any) => s.limit === 3],
    ['show all', (s: any) => s.limit === null],
    ['only North and South', (s: any) => s.filters[0]?.op === 'in' && s.filters[0].value.length === 2],
    ['exclude plums', (s: any) => s.filters.some((f: any) => f.column === 'product' && f.op === 'not_in')],
    ['clear filters', (s: any) => s.filters.length === 0],
    ['filter units > 5', (s: any) => s.filters[0]?.op === 'gt' && s.filters[0].value === 5],
    ['make it a pie chart', (s: any) => s.chartType === 'pie'],
    ['average of prices', (s: any) => s.aggregate === 'mean' && s.encoding.y === 'price'],
    ['use product for the x axis', (s: any) => s.encoding.x === 'product'],
    ['switch to treelike', (s: any) => s.chartType === 'treelike'],
    ['add region to the tree', (s: any) => s.encoding.levels?.includes('region')],
    ['remove region', (s: any) => !s.encoding.levels?.includes('region')],
  ])('understands "%s"', async (message, holds) => {
    shared ??= await newViz(ann);
    const { visualization, reply } = await say(shared.id, shared.rev, message);
    shared = visualization;
    expect(holds(visualization.state), `${reply.content} ${JSON.stringify(visualization.state)}`).toBe(true);
  });
  let shared: any;

  it('explains, undoes, redoes and helps', async () => {
    // Another user: chat is limited to 20 messages a minute.
    const cy = await signUp(t.app, 'cy@example.com');
    let viz = await newViz(cy);
    const ask = async (message: string) => {
      const res = await say(viz.id, viz.rev, message, cy);
      viz = res.visualization;
      return res.reply.content as string;
    };
    expect((await ask('how do I read this?')).length).toBeGreaterThan(50);
    expect((await ask('what does this show?')).length).toBeGreaterThan(20);
    expect(await ask('which charts fit?')).toContain('- ');
    expect(await ask('undo')).toContain('nothing to undo');
    await ask('group by product');
    await ask('undo');
    expect(viz.head).toBe(0);
    await ask('redo');
    expect(viz.head).toBe(1);
    expect(await ask('tell me a joke')).toContain('group by');
    expect(await ask('group by banana')).toContain('region, product');
    expect(viz.stepCount).toBe(2);
  });
});

describe('the built-in assistant with several requests in one message', () => {
  let dee: Client;
  beforeAll(async () => { dee = await signUp(t.app, 'dee@example.com'); });
  const ask = async (message: string) => {
    const viz = await newViz(dee);
    return { viz, ...(await say(viz.id, viz.rev, message, dee)) };
  };

  it('makes every change as one step, the chart type first', async () => {
    const { visualization, reply } = await ask('make it a pie of the top 3');
    expect(visualization.state).toMatchObject({ chartType: 'pie', limit: 3 });
    expect(visualization.stepCount).toBe(2);
    expect(visualization.steps[1].actions[0]).toEqual({ type: 'set_chart_type', chartType: 'pie' });
    expect(reply.content).toContain('pie chart');
    expect(reply.content).not.toContain("didn't understand");
  });

  it.each([
    ['top 2, grouped by product and make it a stacked bar', (s: any) => s.chartType === 'stacked_bar' && s.encoding.color === 'product' && s.limit === 2],
    ['only North and South, average of price, sorted by value ascending', (s: any) => s.filters[0]?.value.length === 2 && s.aggregate === 'mean' && s.encoding.y === 'price' && s.sort.order === 'asc'],
    ['make it a lollipop sorted by label then exclude plums', (s: any) => s.chartType === 'lollipop' && s.sort.by === 'label' && s.filters[0]?.op === 'not_in'],
    ['a donut chart of the total units by product', (s: any) => s.chartType === 'donut' && s.encoding.y === 'units' && s.aggregate === 'sum' && s.encoding.x === 'product'],
  ])('understands "%s"', async (message, holds) => {
    const { visualization, reply } = await ask(message);
    expect(holds(visualization.state), `${reply.content} ${JSON.stringify(visualization.state)}`).toBe(true);
    expect(visualization.stepCount).toBe(2);
  });

  it('says which part it did not understand, and which it could not do', async () => {
    const some = await ask('make it a pie and make it sparkle');
    expect(some.visualization.state.chartType).toBe('pie');
    expect(some.reply.content).toContain('I didn\'t understand "make it sparkle"');
    const half = await ask('make it a line and top 3');
    expect(half.visualization.state.chartType).toBe('line');
    expect(half.reply.content).toContain("I couldn't do that");
  });
});
