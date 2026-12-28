/** Redraws the panels after plain page state has changed. */
import { useSyncExternalStore } from 'react';

let version = 0;
const listeners = new Set<() => void>();

export function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Call after changing state that a panel shows. */
export function refresh() {
  version += 1;
  for (const listener of listeners) listener();
}

/** A component that calls this redraws on every `refresh()`. */
export function usePageState() {
  useSyncExternalStore(subscribe, () => version);
}
