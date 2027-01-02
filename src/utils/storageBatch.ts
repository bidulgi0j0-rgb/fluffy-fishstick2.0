type PersistedState = {
  rawUrls: string;
  videos: unknown;
  domains: unknown;
  units: unknown;
  books: unknown;
  tokenUsage: unknown;
};
type Writer = (state: PersistedState) => void;

/** Coalesces renders during collection while retaining the existing v2 key writers. */
export function createStorageBatch(write: Writer, delayMs = 500) {
  let latest: PersistedState | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let dirty = false;
  const flush = () => {
    if (timer) clearTimeout(timer);
    timer = undefined;
    if (!dirty || !latest) return true;
    try { write(latest); dirty = false; return true; }
    catch { return false; }
  };
  const schedule = (state: PersistedState) => {
    latest = state;
    dirty = true;
    if (!timer) timer = setTimeout(flush, delayMs);
  };
  const attach = () => {
    const onPageHide = () => { flush(); };
    window.addEventListener('pagehide', onPageHide);
    return () => { window.removeEventListener('pagehide', onPageHide); flush(); };
  };
  return { schedule, flush, attach };
}
