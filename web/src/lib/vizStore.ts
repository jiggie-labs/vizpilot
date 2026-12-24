/**
 * The one place that holds an open visualization.
 *
 * `base` is the server's last answer. `ops` are changes not yet confirmed. What the screen shows is always `base` with
 * `ops` replayed on it, so a rollback is just dropping an op. Ops are sent one at a time, so each carries a fresh `rev`.
 */
import { useEffect, useMemo, useSyncExternalStore } from 'react';
import type { Step, Visualization, VizAction } from '../../../shared/api';
import { applyActions } from 'vizkit';
import { ApiError, api, errorMessage, isGuest } from './api';
import { dropMirror, readMirror, writeMirror } from './cache';

type Op = { kind: 'actions'; actions: VizAction[] } | { kind: 'head'; head: number };

export interface VizSnapshot {
  viz: Visualization | null;
  /** Set when the visualization could not be loaded at all. */
  loadError: { status: number; message: string } | null;
  saving: boolean;
  /** The message the assistant is answering now. */
  asking: string | null;
  chatError: string | null;
}

function replay(v: Visualization, op: Op): Visualization {
  if (op.kind === 'head') {
    const step = v.steps[op.head];
    return step ? { ...v, head: op.head, state: step.state } : v;
  }
  const { state, summary } = applyActions(v.state, op.actions, v.dataset.profile);
  const index = v.head + 1;
  const step: Step = { index, state, summary, by: 'user', actions: op.actions, createdAt: new Date().toISOString() };
  return {
    ...v, state, head: index, chartType: state.chartType,
    steps: [...v.steps.slice(0, index), step], stepCount: index + 1,
    publication: v.publication && { ...v.publication, current: false },
    chat: v.chat.map((m) => (m.steps.some((s) => s >= index) ? { ...m, stepsDiscarded: true } : m)),
  };
}

export class VizStore {
  private base: Visualization | null;
  private ops: Op[] = [];
  private chain: Promise<unknown> = Promise.resolve();
  private listeners = new Set<() => void>();
  private events: EventSource | null = null;
  private loaded: Promise<boolean> | null = null;
  private ready = false;
  private newestRev = 0;
  private refetching = false;
  private snap: VizSnapshot;

  constructor(readonly id: string, private toast: (message: string) => void) {
    // The mirror holds only an account's charts. A guest's are in the browser's database already.
    this.base = isGuest() ? null : readMirror(id);
    this.snap = { viz: this.base, loadError: null, saving: false, asking: null, chatError: null };
  }

  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  getSnapshot = () => this.snap;

  private set(patch: Partial<VizSnapshot> = {}) {
    let viz = this.base;
    if (viz) {
      const kept: Op[] = [];
      for (const op of this.ops) {
        try { viz = replay(viz, op); kept.push(op); } catch { /* no longer possible on the new base */ }
      }
      this.ops = kept;
    }
    this.snap = { ...this.snap, ...patch, viz, saving: this.ops.length > 0 };
    this.listeners.forEach((fn) => fn());
  }

  /** Answers can arrive out of order (a slow chat reply): never go back to an older rev. */
  private adopt(v: Visualization, force = false) {
    if (!force && this.base && v.rev < this.base.rev) return;
    this.base = v;
    if (!isGuest()) writeMirror(v);
  }

  start() {
    this.loaded ??= this.load();
    const url = api.eventsUrl(this.id);
    if (url && !this.events && typeof EventSource !== 'undefined') {
      const es = new EventSource(url);
      let dropped = false;
      es.addEventListener('changed', (e) => {
        try { this.newestRev = Math.max(this.newestRev, Number(JSON.parse((e as MessageEvent).data).rev) || 0); } catch { return; }
        void this.catchUp();
      });
      es.onerror = () => { dropped = true; };
      es.onopen = () => { if (dropped) { dropped = false; void this.catchUp(true); } };
      this.events = es;
    }
  }

  stop() { this.events?.close(); this.events = null; }

  retry() { this.loaded = this.load(); }

  private async load(): Promise<boolean> {
    try {
      this.adopt(await api.viz(this.id), true);
      this.ready = true;
      this.set({ loadError: null });
      return true;
    } catch (e) {
      const status = e instanceof ApiError ? e.status : 0;
      if (status === 403 || status === 404) { dropMirror(this.id); this.base = null; }
      this.ops = [];
      this.set({ loadError: { status, message: errorMessage(e) } });
      return false;
    }
  }

  /** Refetch if the server has moved on. Our own changes also raise events, so wait for those answers first. */
  private async catchUp(always = false) {
    if (!this.ready || this.refetching || this.ops.length) return;
    if (!always && this.base && this.newestRev <= this.base.rev) return;
    this.refetching = true;
    try {
      this.adopt(await api.viz(this.id));
      this.set();
    } catch { /* the next event or change tries again */ } finally { this.refetching = false; }
  }

  private enqueue(op: Op) {
    this.ops = [...this.ops, op];
    this.set();
    this.chain = this.chain.then(async () => {
      if (!(await this.loaded) || !this.base || !this.ops.includes(op)) return;
      try {
        const v = op.kind === 'actions'
          ? await api.actions(this.id, this.base.rev, op.actions)
          : await api.head(this.id, this.base.rev, op.head);
        this.ops = this.ops.filter((o) => o !== op);
        this.adopt(v);
      } catch (e) {
        // Later changes were made on top of this one, so they go too.
        this.ops = [];
        if (e instanceof ApiError && e.status === 409) {
          await this.takeCurrent(e);
          this.toast('This chart was changed somewhere else. You now have the latest version; make your change again.');
        } else this.toast(errorMessage(e));
      }
      this.set();
      void this.catchUp();
    });
  }

  /** Runs after the changes already queued. Everything here bumps `rev`, so two at once would refuse one of them. */
  private inTurn(job: () => Promise<void>): Promise<void> {
    const done = this.chain.then(async () => { await this.loaded; await job(); this.set(); });
    this.chain = done.catch(() => {});
    return done;
  }

  /** A 409 carries the current visualization. If it doesn't, fetch it. */
  private async takeCurrent(e: ApiError) {
    const current = (e.body as { visualization?: Visualization } | null)?.visualization;
    try { this.adopt(current ?? (await api.viz(this.id)), true); } catch { /* keep what we have */ }
  }

  /** The only way a control or the chart changes the visualization. Several actions make one step. */
  dispatch = (...actions: VizAction[]) => {
    const viz = this.snap.viz;
    if (!viz || !actions.length) return;
    try { applyActions(viz.state, actions, viz.dataset.profile); } catch (e) { this.toast(errorMessage(e)); return; }
    this.enqueue({ kind: 'actions', actions });
  };

  goTo = (head: number) => {
    const viz = this.snap.viz;
    if (!viz || head === viz.head || !viz.steps[head]) return;
    this.enqueue({ kind: 'head', head });
  };
  undo = () => { if (this.snap.viz) this.goTo(this.snap.viz.head - 1); };
  redo = () => { if (this.snap.viz) this.goTo(this.snap.viz.head + 1); };

  rename = async (name: string) => {
    const before = this.base?.name;
    if (!this.base || before === undefined || !name || name === before) return;
    this.base = { ...this.base, name };
    this.set();
    await this.inTurn(async () => {
      try { this.adopt(await api.renameViz(this.id, name)); } catch (e) {
        if (this.base) this.base = { ...this.base, name: before };
        this.toast(errorMessage(e));
      }
    });
  };

  /** True when the assistant answered. */
  ask = async (message: string): Promise<boolean> => {
    if (this.snap.asking) return false;
    this.set({ asking: message, chatError: null });
    await this.chain;
    let error: string | null = null;
    for (let attempt = 0; ; attempt++) {
      if (!(await this.loaded) || !this.base) { error = 'This visualization could not be loaded.'; break; }
      try { this.adopt(await api.chat(this.id, this.base.rev, message)); break; } catch (e) {
        if (e instanceof ApiError && e.status === 409 && attempt === 0) { await this.takeCurrent(e); this.set(); continue; }
        error = errorMessage(e);
        break;
      }
    }
    this.set({ asking: null, chatError: error });
    void this.catchUp(error !== null);
    return error === null;
  };

  /** Publishes what is on screen: changes not yet saved go first. Throws, so that the dialog can say what went wrong. */
  publish = () => this.inTurn(async () => {
    if (!this.base) return;
    try { this.adopt(await api.publish(this.id, this.base.rev)); } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        await this.takeCurrent(e);
        this.set();
        throw new Error('This chart was changed somewhere else. Check the latest version, then publish it.');
      }
      throw e;
    }
  });
  unpublish = () => this.inTurn(async () => { this.adopt(await api.unpublish(this.id)); });

  clearChat = async () => {
    await this.inTurn(async () => {
      try { this.adopt(await api.clearChat(this.id)); } catch (e) { this.toast(errorMessage(e)); }
    });
    this.set({ chatError: null });
  };
}

export function useVizStore(id: string, toast: (message: string) => void) {
  const store = useMemo(() => new VizStore(id, toast), [id, toast]);
  useEffect(() => { store.start(); return () => store.stop(); }, [store]);
  return [store, useSyncExternalStore(store.subscribe, store.getSnapshot)] as const;
}
