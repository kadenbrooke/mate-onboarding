import { useSyncExternalStore } from 'react';

const never = () => () => {};

/**
 * False on the server and on the browser's first (hydrating) render, true right
 * after. For anything worked out from the viewer's clock or timezone: the server
 * runs in UTC, so printing it on the first render makes React throw the whole
 * page away and rebuild it (error #418).
 */
export function useHydrated(): boolean {
  return useSyncExternalStore(never, () => true, () => false);
}
