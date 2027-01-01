import type {
  ParsedYouTubeLink,
  ParseUrlsSummary,
  QueueItem,
  VideoRecord,
  VideoSegmentSpec,
} from '../types';

const VIDEO_ID_REGEX = /^[A-Za-z0-9_-]{11}$/;
const PLAYLIST_ID_REGEX = /^[A-Za-z0-9_-]{6,80}$/;

const YOUTUBE_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtu.be',
  'www.youtu.be',
]);

export function buildThumbnailUrl(videoId: string): string {
  return `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
}

export function formatSecondsToTime(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function extractYouTubeInfo(rawLine: string): ParsedYouTubeLink {
  const raw = rawLine.trim();
  if (!raw) {
    return {
      raw,
      videoId: null,
      playlistId: null,
      canonicalUrl: null,
      isShort: false,
      kind: 'invalid',
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return {
      raw,
      videoId: null,
      playlistId: null,
      canonicalUrl: null,
      isShort: false,
      kind: 'invalid',
    };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return {
      raw,
      videoId: null,
      playlistId: null,
      canonicalUrl: null,
      isShort: false,
      kind: 'invalid',
    };
  }

  const host = parsed.hostname.toLowerCase();
  if (!YOUTUBE_HOSTS.has(host)) {
    return {
      raw,
      videoId: null,
      playlistId: null,
      canonicalUrl: null,
      isShort: false,
      kind: 'invalid',
    };
  }

  const rawList = parsed.searchParams.get('list');
  const playlistId = rawList && PLAYLIST_ID_REGEX.test(rawList) ? rawList : null;

  let candidateVideoId: string | null = null;
  let isShort = false;

  if (host === 'youtu.be' || host === 'www.youtu.be') {
    const seg = parsed.pathname.split('/').filter(Boolean)[0] ?? '';
    if (VIDEO_ID_REGEX.test(seg)) candidateVideoId = seg;
  } else {
    const parts = parsed.pathname.split('/').filter(Boolean);
    if (parts[0] === 'watch') {
      const v = parsed.searchParams.get('v') ?? '';
      if (VIDEO_ID_REGEX.test(v)) candidateVideoId = v;
    } else if (parts[0] === 'shorts' && parts[1] && VIDEO_ID_REGEX.test(parts[1])) {
      candidateVideoId = parts[1];
      isShort = true;
    } else if (
      (parts[0] === 'embed' || parts[0] === 'live') &&
      parts[1] &&
      VIDEO_ID_REGEX.test(parts[1])
    ) {
      candidateVideoId = parts[1];
    } else if (parts[0] === 'playlist' && playlistId) {
      return {
        raw,
        videoId: null,
        playlistId,
        canonicalUrl: null,
        isShort: false,
        kind: 'playlist_only',
      };
    }
  }

  if (candidateVideoId) {
    return {
      raw,
      videoId: candidateVideoId,
      playlistId,
      canonicalUrl: `https://www.youtube.com/watch?v=${candidateVideoId}`,
      isShort,
      kind: playlistId ? 'video_with_playlist' : 'video',
    };
  }

  if (playlistId) {
    return {
      raw,
      videoId: null,
      playlistId,
      canonicalUrl: null,
      isShort: false,
      kind: 'playlist_only',
    };
  }

  return {
    raw,
    videoId: null,
    playlistId: null,
    canonicalUrl: null,
    isShort: false,
    kind: 'invalid',
  };
}

export function parseYouTubeUrlLines(
  text: string,
  existingVideos: Record<string, VideoRecord> = {},
): ParseUrlsSummary {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const seenVideoIds = new Set<string>();
  const duplicateVideoIds: string[] = [];
  const playlistSet = new Set<string>();
  const uniqueVideos: QueueItem[] = [];
  const invalidLines: string[] = [];

  for (const line of lines) {
    const info = extractYouTubeInfo(line);
    if (info.playlistId) playlistSet.add(info.playlistId);

    if (info.kind === 'invalid') {
      invalidLines.push(line);
      continue;
    }

    if (info.kind === 'playlist_only' || !info.videoId || !info.canonicalUrl) {
      continue;
    }

    if (seenVideoIds.has(info.videoId)) {
      duplicateVideoIds.push(info.videoId);
      continue;
    }

    seenVideoIds.add(info.videoId);
    const saved = existingVideos[info.videoId];
    let status: QueueItem['status'] = 'pending';
    let errorReason: string | undefined;

    if (saved) {
      if (saved.status === 'completed') status = 'completed';
      else if (saved.status === 'failed') {
        status = 'failed';
        errorReason = saved.errorReason;
      }
    }

    uniqueVideos.push({
      videoId: info.videoId,
      url: info.canonicalUrl,
      originalUrl: info.raw,
      isShort: info.isShort,
      playlistId: info.playlistId ?? undefined,
      status,
      errorReason,
    });
  }

  return {
    totalLines: lines.length,
    uniqueVideos,
    duplicateVideoIds,
    playlistIds: Array.from(playlistSet),
    invalidLines,
  };
}

export function buildVideoSegments(
  durationSeconds: number,
  maxSegmentSeconds = 600,
  overlapSeconds = 10,
): VideoSegmentSpec[] {
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) return [];
  const safeDuration = Math.ceil(durationSeconds);
  if (safeDuration <= maxSegmentSeconds) {
    return [
      {
        index: 0,
        label: `00:00–${formatSecondsToTime(safeDuration)}`,
        startOffsetSec: 0,
        endOffsetSec: safeDuration,
        startOffset: '0s',
        endOffset: `${safeDuration}s`,
      },
    ];
  }

  const segments: VideoSegmentSpec[] = [];
  let start = 0;
  let index = 0;

  while (start < safeDuration) {
    const end = Math.min(safeDuration, start + maxSegmentSeconds);
    segments.push({
      index,
      label: `${formatSecondsToTime(start)}–${formatSecondsToTime(end)}`,
      startOffsetSec: start,
      endOffsetSec: end,
      startOffset: `${start}s`,
      endOffset: `${end}s`,
    });
    if (end >= safeDuration) break;
    start = Math.max(start + 1, end - overlapSeconds);
    index += 1;
  }

  return segments;
}

export function isSafeHttpUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}
