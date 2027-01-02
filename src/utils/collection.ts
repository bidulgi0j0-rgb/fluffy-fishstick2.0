import type { VideoRecord } from '../types';

export type CollectionItem = { videoId: string };
export type Completed = { status: 'completed' };
export type Context = { stopped: () => boolean; quotaReached: () => boolean };
export type Checkpoint = { pending: string[]; completed: string[] };

/** Run distinct video jobs concurrently, publishing only in input order. */
export async function runOrderedVideoPool<T extends CollectionItem>(
  items: T[],
  initialCompleted: Iterable<string>,
  width: number,
  stopped: () => boolean,
  quotaReached: () => boolean,
  process: (item: T, context: Context) => Promise<'completed' | 'failed' | 'quota' | 'paused'>,
  publish: (checkpoint: Checkpoint) => void,
  persistInOrder = false,
): Promise<void> {
  if (!Number.isInteger(width) || width < 2 || width > 4) throw new RangeError('worker width must be 2..4');
  const unique = [...new Map(items.map(item => [item.videoId, item])).values()];
  const completed = new Set(initialCompleted);
  const pending = unique.filter(item => !completed.has(item.videoId));
  let cursor = 0;
  let nextCommit = 0;
  let stopStarting = false;
  const ready = new Set<string>();
  function checkpoint() {
    const contiguous: string[] = [];
    while (nextCommit < pending.length && ready.has(pending[nextCommit].videoId)) {
      contiguous.push(pending[nextCommit].videoId);
      nextCommit++;
    }
    publish({
      pending: pending.slice(nextCommit).filter(item => !ready.has(item.videoId)).map(item => item.videoId),
      completed: [...completed, ...contiguous],
    });
  }
  async function worker() {
    while (cursor < pending.length && !stopStarting) {
      const item = pending[cursor++];
      if (stopped() || quotaReached()) { stopStarting = true; break; }
      let outcome: Awaited<ReturnType<typeof process>>;
      try {
        outcome = await process(item, { stopped, quotaReached });
      } catch {
        stopStarting = true;
        break;
      }
      if (outcome === 'quota' || outcome === 'paused') { stopStarting = true; checkpoint(); break; }
      if (persistInOrder) {
        ready.add(item.videoId);
        checkpoint();
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(width, pending.length) }, worker));
  if (!persistInOrder) publish({ pending: pending.slice(cursor).map(item => item.videoId), completed: [...completed] });
}

export function cachedMeta<T extends { title?: string | null; durationSeconds?: number | null }>(
  data: T,
  videoId: string,
  isShort?: boolean,
): Pick<VideoRecord, 'title' | 'durationSeconds' | 'isShort'> {
  return {
    title: data.title?.trim() || videoId,
    ...(data.durationSeconds && data.durationSeconds > 0 ? { durationSeconds: data.durationSeconds } : {}),
    isShort: isShort ?? false,
  };
}
