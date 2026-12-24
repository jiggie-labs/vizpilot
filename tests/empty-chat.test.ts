import { describe, expect, it } from 'vitest';
import { REFUSAL } from '../server/agents/service';
import { newViz, setup, signUp } from './helpers';

async function chat(agents?: Parameters<typeof setup>[0]) {
  const t = await setup(agents);
  const ann = await signUp(t.app, 'ann@example.com');
  const viz = await newViz(ann);
  const say = async (message: string) => {
    const { body } = await ann.get(`/api/visualizations/${viz.id}`);
    return (await ann.post(`/api/visualizations/${viz.id}/chat`, { rev: body.visualization.rev, message })).body.reply.content as string;
  };
  return { ...t, ann, viz, say };
}

describe('an empty chart after a message', () => {
  it('is explained by the built-in assistant, and not once it is undone', async () => {
    const { say } = await chat();
    const reply = await say('filter units > 1000');
    expect(reply).toContain('The chart is empty. No rows match the filter "units above 1000"');
    expect(reply).toContain('say "undo"');
    // Still empty at the next message, whatever it asks.
    expect(await say('how do I read this chart?')).toContain('No rows match the filter');
    expect(await say('undo')).not.toContain('The chart is empty');
  });

  it('is explained for the agent service, whatever the model says', async () => {
    const context: { run?: () => Promise<void> } = {};
    const { db, ann, viz, say } = await chat({ agents: { reply: async () => { await context.run?.(); return 'All done.'; } } });
    context.run = async () => {
      const { tools } = await import('../server/agents/tools');
      await tools.change_chart!({ db, userId: ann.id, vizId: viz.id }, { actions: [{ type: 'add_filter', filter: { column: 'units', op: 'gt', value: 1000 } }] });
    };
    expect(await say('hide the small ones')).toMatch(/^All done\.\n\nThe chart is empty\. No rows match the filter "units above 1000"/);
  });

  it('adds nothing to a refusal', async () => {
    let refuse = false;
    const { say } = await chat({ agents: { reply: async () => (refuse ? REFUSAL : 'Fine.') } });
    expect(await say('hello')).toBe('Fine.');
    refuse = true;
    expect(await say('what is the weather?')).toBe(REFUSAL);
  });
});
