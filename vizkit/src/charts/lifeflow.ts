/**
 * LifeFlow, after the design of Wongsuphasawat et al. (CHI 2011, University of Maryland HCIL): the spec, when to suggest it
 * and which columns it starts with. The sequences are worked out in ../sequences.ts. No code of theirs is used.
 */
import type { ColumnProfile, DatasetProfile, VizState } from '../types';
import type { ChartDef } from './shared';

/** Names that say a column tells one case from another: "Patient ID", "case_id", "ticket", "CustomerID". */
const CASE_NAME = /(case|patient|person|user|customer|client|session|visitor|ticket|applicant|application|account|member|student|device|order|journey|trip)s?([\s_-]*(id|number|no|key|ref|name|#))?$/i;
const ID_NAME = /(^id$|[\s_-]id$|[a-z]I[Dd]$)/;
const EVENT_NAME = /(event|action|activity|step|stage|status|type|page)s?([\s_-]*name)?$/i;
const TIME_NAME = /(time|timestamp|day|hour|minute|second|week|step|order|sequence)/i;
/** More events than this have too few colours and too many branches to read. */
const FEW_EVENTS = 30;

const looksLikeCase = (c: ColumnProfile) => CASE_NAME.test(c.name) || ID_NAME.test(c.name);
/** Values that come back, so that a case has several rows. */
const repeats = (c: ColumnProfile, rows: number) => c.distinct > 1 && c.distinct <= rows / 1.5;

/** The columns for the three roles. `preferred`, such as the last chart's columns, are tried first. */
function columns(profile: DatasetProfile, preferred: string[] = []): { case?: ColumnProfile; event?: ColumnProfile; time?: ColumnProfile } {
  const all = profile.columns.filter((c) => c.count > 0);
  const first = [...preferred.flatMap((name) => all.filter((c) => c.name === name)), ...all];
  const time = first.find((c) => c.type === 'date' && c.distinct > 1)
    ?? first.find((c) => c.type === 'number' && c.distinct > 1 && TIME_NAME.test(c.name))
    ?? first.find((c) => c.type === 'number' && c.distinct > 1);
  const others = all.filter((c) => c !== time && c.type !== 'date');
  const cases = others.filter((c) => looksLikeCase(c) || repeats(c, profile.rowCount)).sort((a, b) => Number(looksLikeCase(b)) - Number(looksLikeCase(a)) || b.distinct - a.distinct);
  const id = cases[0];
  const few = first.filter((c) => c !== id && c !== time && c.type !== 'date' && (c.distinct > 1 || EVENT_NAME.test(c.name)) && c.distinct <= FEW_EVENTS);
  const event = few.find((c) => preferred.includes(c.name) && c.type !== 'number') ?? few.find((c) => EVENT_NAME.test(c.name))
    ?? few.find((c) => c.type !== 'number' && c.distinct > 2) ?? few[0];
  return { case: id, event, time };
}

export const lifeflow: ChartDef = {
  spec: {
    id: 'lifeflow', name: 'LifeFlow', family: 'trend', view: 'sequences',
    summary: 'Sums up many event sequences as a tree: which events follow which, for how many cases, and after how long.',
    origin: {
      kind: 'adapted', text: 'Designed as LifeFlow by Wongsuphasawat and colleagues at the University of Maryland’s Human-Computer Interaction Lab, published at CHI 2011. The code here is our own.',
      credits: [{ name: 'Wongsuphasawat et al., University of Maryland HCIL', url: 'https://www.cs.umd.edu/projects/hcil/lifeflow' }],
    },
    roles: [
      { role: 'case', label: 'Cases', accepts: ['category', 'text', 'number', 'boolean'], required: true, description: 'What each sequence belongs to, such as a patient, a ticket or a visitor. Rows with the same value are one case.' },
      { role: 'event', label: 'Events', accepts: ['category', 'text', 'boolean', 'number'], required: true, description: 'What happened in each row. Reads best with about 2 to 10 different events.' },
      { role: 'time', label: 'Time', accepts: ['date', 'number'], required: true, description: 'When it happened: a date, with a time of day if there is one, or a number such as a step or a day count.' },
    ],
    options: [
      { key: 'gap', label: 'Typical gap', kind: 'select', default: 'median', choices: [{ value: 'median', label: 'Median' }, { value: 'mean', label: 'Mean' }], description: 'How the time between two events is summed up over the cases. The median is not pulled around by a few very slow cases.' },
      { key: 'events', label: 'Events along each path', kind: 'number', min: 1, max: 30, default: 8, description: 'Later events are counted as "+N more".' },
      { key: 'branches', label: 'Branches after each event', kind: 'number', min: 2, max: 20, default: 5, description: 'The most common next events. The other cases are counted as "+N more".' },
    ],
    supports: { aggregate: false, sort: false, limit: false, groupBy: false },
    guide: {
      howToRead: [
        'Read from left to right. Every case starts at the left edge with its first event, one coloured bar for each event.',
        'Cases that have had the same events so far share a bar. Its height is the number of cases.',
        'The distance between two bars is the typical time between those two events, the median unless set to the mean.',
        'Empty space under the branches that leave a bar is the cases whose sequence ends there. A grey "+N more" bar is cases that go on, but aren’t drawn.',
        'Events of one case at the same time are put in the order of their names.',
      ],
      goodFor: ['Seeing the usual paths through a process and the unusual ones.', 'Finding where cases wait, stop or go back.'],
      notGoodFor: ['Events that last a while and overlap: each row is a single moment.', 'Many kinds of event, which split into too many thin branches. Filter or merge them first.', 'Comparing two groups side by side. Filter to one, then the other.'],
      recipes: [
        { goal: 'Find the most common path', how: 'Follow the tallest bar at each step from the left.' },
        { goal: 'Find where the time goes', how: 'Look for the widest distances, then hover the bar after one to read the typical gap.' },
        { goal: 'Compare two groups of cases', how: 'Add a filter on a column that describes the case, such as its priority, and compare the paths.' },
        { goal: 'Leave out a routine event', how: 'Click it in the legend and choose "Exclude this". The events around it join up.' },
        { goal: 'See longer or rarer paths', how: 'Raise the number of events along each path, or of branches after each event.' },
      ],
      interactions: ['Hover a bar to see the path that leads to it, its cases, their share and the typical gap before it.', 'Click a bar or a legend entry to keep only that event or exclude it. This adds a filter.'],
    },
  },
  aliases: ['life_flow'],
  noAxes: true,
  encode: (profile, preferred) => {
    const picked = columns(profile, preferred);
    return Object.fromEntries(Object.entries(picked).flatMap(([role, c]) => (c ? [[role, c.name]] : []))) as VizState['encoding'];
  },
  recommend: ({ profile }) => {
    const { case: id, event, time } = columns(profile);
    const events = id && event && time && time.type === 'date' && time.distinct >= 5 && looksLikeCase(id) && repeats(id, profile.rowCount)
      && id.distinct >= 10 && id.count >= profile.rowCount * 0.9 && event.distinct > 1;
    if (!events) return [0, 'Needs events: a column such as a ticket or patient id whose values repeat, an event column with a few values, and a date.'];
    return [0.96, `Your rows look like events: ${id.name} comes back on several rows, ${event.name} says what happened (${event.distinct} values) and ${time.name} says when.`];
  },
};
