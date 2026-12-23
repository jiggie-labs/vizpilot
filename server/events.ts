import { EventEmitter } from 'node:events';

/** Tells open tabs that a visualization changed. In this process only. */
const emitter = new EventEmitter();
emitter.setMaxListeners(0);

export const emitChanged = (vizId: string, rev: number) => void emitter.emit(vizId, rev);

export function onChanged(vizId: string, listener: (rev: number) => void): () => void {
  emitter.on(vizId, listener);
  return () => void emitter.off(vizId, listener);
}
