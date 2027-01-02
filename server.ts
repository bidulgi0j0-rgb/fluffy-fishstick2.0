import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { GoogleGenAI } from '@google/genai';
import { z } from 'zod';

const PORT = Number(process.env.PORT) || 3000;
const GEMINI_MODEL = 'gemini-helium';
const VIDEO_ID_REGEX = /^[A-Za-z0-9_-]{11}$/;
const PLAYLIST_ID_REGEX = /^[A-Za-z0-9_-]{6,80}$/;

const app = express();
app.use(express.json({ limit: '2mb' }));

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function buildThumbnailUrl(videoId: string): string {
  return `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
}

function parseIsoDurationToSeconds(iso: string): number | undefined {
  const match = iso.match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/);
  if (!match) return undefined;
  const hours = Number(match[1] ?? 0);
  const mins = Number(match[2] ?? 0);
  const secs = Number(match[3] ?? 0);
  const total = hours * 3600 + mins * 60 + secs;
  return total > 0 ? total : undefined;
}

function emptyUsage() {
  return { inputTokens: 0, outputTokens: 0, thoughtTokens: 0, totalTokens: 0 };
}

function extractUsage(usage: unknown): {
  inputTokens: number;
  outputTokens: number;
  thoughtTokens: number;
  totalTokens: number;
} {
  const u = (usage && typeof usage === 'object' ? usage : {}) as Record<string, unknown>;
  const inputTokens = Number(u.total_input_tokens) || 0;
  const outputTokens = Number(u.total_output_tokens) || 0;
  const thoughtTokens = Number(u.total_thought_tokens) || 0;
  const totalTokens = Number(u.total_tokens) || inputTokens + outputTokens + thoughtTokens;
  return { inputTokens, outputTokens, thoughtTokens, totalTokens };
}

function classifyApiError(err: unknown): {
  status: number;
  errorCode: string;
  errorReason: string;
  isQuotaError: boolean;
  needsSegmentation: boolean;
} {
  const message = err instanceof Error ? err.message : String(err ?? 'Unknown error');
  const lower = message.toLowerCase();
  const statusProp =
    err && typeof err === 'object' && 'status' in err
      ? Number((err as { status?: unknown }).status)
      : 0;

  if (
    statusProp === 429 ||
    lower.includes('resource_exhausted') ||
    lower.includes('quota') ||
    lower.includes('rate limit')
  ) {
    return {
      status: 429,
      errorCode: 'RESOURCE_EXHAUSTED',
      errorReason: 'API 토큰 또는 요청 한도에 도달했습니다. 잠시 후 이어서 진행해 주세요.',
      isQuotaError: true,
      needsSegmentation: false,
    };
  }

  if (
    statusProp === 403 ||
    lower.includes('permission_denied') ||
    lower.includes('api_key_invalid') ||
    lower.includes('api key')
  ) {
    return {
      status: 403,
      errorCode: 'API_KEY_ERROR',
      errorReason: 'Gemini API 키 설정을 확인해 주세요. (Settings > Secrets)',
      isQuotaError: false,
      needsSegmentation: false,
    };
  }

  if (
    lower.includes('token') &&
    (lower.includes('limit') || lower.includes('exceed') || lower.includes('too large'))
  ) {
    return {
      status: 413,
      errorCode: 'TOKEN_LIMIT_EXCEEDED',
      errorReason: '영상 분량이 한 번의 호출 한도를 초과했습니다. 구간 분할 분석이 필요합니다.',
      isQuotaError: false,
      needsSegmentation: true,
    };
  }

  if (
    lower.includes('private') ||
    lower.includes('unavailable') ||
    lower.includes('not found') ||
    statusProp === 404
  ) {
    return {
      status: 404,
      errorCode: 'VIDEO_UNAVAILABLE',
      errorReason: '비공개·삭제·지역 제한 등으로 영상에 접근할 수 없습니다.',
      isQuotaError: false,
      needsSegmentation: false,
    };
  }

  return {
    status: statusProp >= 400 && statusProp < 600 ? statusProp : 500,
    errorCode: 'ANALYSIS_FAILED',
    errorReason: '영상 처리 중 오류가 발생했습니다. 내용을 생성하지 않고 실패로 기록합니다.',
    isQuotaError: false,
    needsSegmentation: false,
  };
}

async function fetchVideoMetadata(videoId: string): Promise<{
  title?: string;
  durationSeconds?: number;
  thumbnailUrl: string;
}> {
  let title: string | undefined;
  let durationSeconds: number | undefined;
  const thumbnailUrl = buildThumbnailUrl(videoId);

  try {
    const oembedUrl = new URL('https://www.youtube.com/oembed');
    oembedUrl.searchParams.set('url', `https://www.youtube.com/watch?v=${videoId}`);
    oembedUrl.searchParams.set('format', 'json');
    const resp = await fetch(oembedUrl.toString(), { signal: AbortSignal.timeout(5000) });
    if (resp.ok) {
      const data = (await resp.json()) as { title?: unknown };
      if (typeof data.title === 'string' && data.title.trim()) {
        title = data.title.trim();
      }
    }
  } catch {
    // Non-fatal: continue without oEmbed title.
  }

  const youtubeKey = process.env.YOUTUBE_API_KEY?.trim();
  if (youtubeKey) {
    try {
      const apiUrl = new URL('https://www.googleapis.com/youtube/v3/videos');
      apiUrl.searchParams.set('part', 'snippet,contentDetails');
      apiUrl.searchParams.set('id', videoId);
      apiUrl.searchParams.set('key', youtubeKey);
      const resp = await fetch(apiUrl.toString(), { signal: AbortSignal.timeout(6000) });
      if (resp.ok) {
        const data = (await resp.json()) as {
          items?: Array<{
            snippet?: { title?: string };
            contentDetails?: { duration?: string };
          }>;
        };
        const item = data.items?.[0];
        if (item?.snippet?.title) title = item.snippet.title.trim();
        if (item?.contentDetails?.duration) {
          durationSeconds = parseIsoDurationToSeconds(item.contentDetails.duration);
        }
      }
    } catch {
      // Non-fatal: continue without YouTube Data API metadata.
    }
  }

  return { title, durationSeconds, thumbnailUrl };
}

/**
 * SSRF-safe thumbnail fetch: host is hardcoded to i.ytimg.com and videoId is validated by VIDEO_ID_REGEX.
 */
async function fetchThumbnailBase64(videoId: string): Promise<string | null> {
  if (!VIDEO_ID_REGEX.test(videoId)) return null;
  try {
    const resp = await fetch(`https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`, {
      signal: AbortSignal.timeout(4500),
    });
    if (!resp.ok) return null;
    const contentType = resp.headers.get('content-type') || '';
    if (!contentType.toLowerCase().startsWith('image/')) return null;
    const buffer = await resp.arrayBuffer();
    if (buffer.byteLength === 0 || buffer.byteLength > 1_500_000) return null;
    return Buffer.from(buffer).toString('base64');
  } catch {
    return null;
  }
}

function safeJsonParse<T>(raw: string | undefined): T | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  try {
    return JSON.parse(trimmed) as T;
  } catch {
    const stripped = trimmed
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();
    try {
      return JSON.parse(stripped) as T;
    } catch {
      return null;
    }
  }
}

function normalizeStage(value: unknown): '개념' | '원인' | '방법' | '실천' {
  if (value === '개념' || value === '원인' || value === '방법' || value === '실천') {
    return value;
  }
  return '개념';
}

app.get('/api/status', (_req, res) => {
  res.json({
    hasGeminiKey: Boolean(process.env.GEMINI_API_KEY?.trim()),
    hasYoutubeKey: Boolean(process.env.YOUTUBE_API_KEY?.trim()),
    model: GEMINI_MODEL,
  });
});

const playlistSchema = z.object({
  playlistIds: z.array(z.string().regex(PLAYLIST_ID_REGEX)).max(20),
});

app.post('/api/playlist/expand', async (req, res) => {
  const parsed = playlistSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: '재생목록 ID 형식이 올바르지 않습니다.' });
    return;
  }

  const youtubeKey = process.env.YOUTUBE_API_KEY?.trim();
  if (!youtubeKey) {
    res.json({
      configured: false,
      expandedUrls: [],
      message: '서버에 YouTube Data API 키가 설정되지 않아 재생목록 전체를 펼치지 않았습니다.',
    });
    return;
  }

  const expandedSet = new Set<string>();
  const errors: string[] = [];

  for (const playlistId of parsed.data.playlistIds) {
    try {
      let pageToken = '';
      let pages = 0;
      while (pages < 4) {
        const apiUrl = new URL('https://www.googleapis.com/youtube/v3/playlistItems');
        apiUrl.searchParams.set('part', 'contentDetails');
        apiUrl.searchParams.set('playlistId', playlistId);
        apiUrl.searchParams.set('maxResults', '50');
        apiUrl.searchParams.set('key', youtubeKey);
        if (pageToken) apiUrl.searchParams.set('pageToken', pageToken);

        const resp = await fetch(apiUrl.toString(), { signal: AbortSignal.timeout(8000) });
        if (!resp.ok) {
          errors.push(`재생목록 ${playlistId} 조회 실패 (${resp.status})`);
          break;
        }
        const data = (await resp.json()) as {
          items?: Array<{ contentDetails?: { videoId?: string } }>;
          nextPageToken?: string;
        };
        for (const item of data.items ?? []) {
          const vid = item.contentDetails?.videoId;
          if (vid && VIDEO_ID_REGEX.test(vid)) {
            expandedSet.add(`https://www.youtube.com/watch?v=${vid}`);
          }
        }
        if (!data.nextPageToken) break;
        pageToken = data.nextPageToken;
        pages += 1;
      }
    } catch {
      errors.push(`재생목록 ${playlistId} 연결 실패`);
    }
  }

  res.json({
    configured: true,
    expandedUrls: Array.from(expandedSet),
    errors,
    message:
      expandedSet.size > 0
        ? `재생목록에서 영상 ${expandedSet.size}개를 추가로 불러왔습니다.`
        : '재생목록에서 추가 영상을 찾지 못했습니다.',
  });
});

const metaSchema = z.object({
  videoId: z.string().regex(VIDEO_ID_REGEX),
});

app.post('/api/video/meta', async (req, res) => {
  const parsed = metaSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: '유효한 영상 ID가 아닙니다.' });
    return;
  }
  const meta = await fetchVideoMetadata(parsed.data.videoId);
  res.json({
    videoId: parsed.data.videoId,
    title: meta.title ?? null,
    durationSeconds: meta.durationSeconds ?? null,
    thumbnailUrl: meta.thumbnailUrl,
  });
});

/**
 * Lightweight 1st-pass domain classification using ONLY video title + thumbnail image.
 * Saves tokens and establishes broad library domains before full video unit extraction.
 */
const preclassifySchema = z.object({
  videoId: z.string().regex(VIDEO_ID_REGEX),
  title: z.string().max(300).optional(),
  existingDomains: z.array(z.string().max(60)).max(40).optional(),
});

const preclassifyResponseSchema = {
  type: 'object',
  properties: {
    preDomain: {
      type: 'string',
      description: '제목과 썸네일만 보고 판단한 가장 적합한 상위 분야명(명사구 2~10자). 기존 분야와 유사하면 재사용.',
    },
  },
  required: ['preDomain'],
} as const;

app.post('/api/preclassify-video', async (req, res) => {
  const parsed = preclassifySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: '요청 형식이 올바르지 않습니다.' });
    return;
  }

  const ai = getGeminiClient();
  if (!ai) {
    res.json({ preDomain: null, usage: emptyUsage() });
    return;
  }

  const { videoId, title, existingDomains } = parsed.data;
  const thumbBase64 = await fetchThumbnailBase64(videoId);

  if (!thumbBase64 && !title?.trim()) {
    res.json({ preDomain: null, usage: emptyUsage() });
    return;
  }

  const existingHint =
    existingDomains && existingDomains.length > 0
      ? `기존 서재 분야(비슷하면 반드시 재사용해 분야 분산을 막을 것): ${existingDomains.join(', ')}`
      : '분야명은 고정되지 않았다. 내용이 가장 잘 드러나는 간결하고 명료한 한국어 명사구(2~10자)를 스스로 정하라. 단, 음악·작곡·화성학 관련은 반드시 "음악"으로 묶는다.';

  const inputBlocks: Array<
    | { type: 'text'; text: string }
    | { type: 'image'; mime_type: string; data: string }
  > = [];

  if (thumbBase64) {
    inputBlocks.push({
      type: 'image',
      mime_type: 'image/jpeg',
      data: thumbBase64,
    });
  }

  inputBlocks.push({
    type: 'text',
    text: [
      '영상 본문 분석이 아니라 서재 1차 배치용 경량 분류다. 제목과 썸네일만 보고 상위 분야명 하나만 고른다.',
      '내용을 추측하거나 요약하지 말고 분야명(preDomain)만 반환하라.',
      existingHint,
      title?.trim() ? `영상 제목: ${title.trim()}` : '영상 제목 없음(썸네일만 참고).',
    ].join('\n'),
  });

  try {
    const interaction = await ai.interactions.create({
      model: GEMINI_MODEL,
      system_instruction: '제목과 썸네일만 보고 도서관 상위 분야명 하나만 간결히 반환한다. 음악 관련은 "음악"으로 통일한다.',
      input: inputBlocks,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: preclassifyResponseSchema,
      },
      store: false,
    });

    const usage = extractUsage(interaction.usage);
    const data = safeJsonParse<{ preDomain?: string }>(interaction.output_text);
    const preDomain = data?.preDomain?.trim().slice(0, 40) || null;
    res.json({ preDomain, usage });
  } catch (err) {
    const info = classifyApiError(err);
    if (info.isQuotaError) {
      res.status(429).json({
        preDomain: null,
        usage: emptyUsage(),
        isQuotaError: true,
        errorReason: info.errorReason,
      });
      return;
    }
    res.json({ preDomain: null, usage: emptyUsage() });
  }
});

const analyzeSchema = z.object({
  videoId: z.string().regex(VIDEO_ID_REGEX),
  title: z.string().max(300).optional(),
  durationSeconds: z.number().positive().max(86400).optional(),
  isShort: z.boolean().optional(),
  preDomain: z.string().max(60).optional(),
  existingDomains: z.array(z.string().max(60)).max(40).optional(),
  existingSubtopics: z.array(z.string().max(80)).max(80).optional(),
  segment: z
    .object({
      label: z.string().max(40),
      startOffset: z.string().regex(/^\d+(?:\.\d+)?s$/),
      endOffset: z.string().regex(/^\d+(?:\.\d+)?s$/),
    })
    .optional(),
});

const analyzeResponseSchema = {
  type: 'object',
  properties: {
    accessible: {
      type: 'boolean',
      description: '실제 영상 화면과 음성을 확인하여 분석 가능했으면 true, 접근 실패·비공개·확인 불가면 false.',
    },
    inaccessibleReason: {
      type: 'string',
      description: 'accessible이 false일 때의 구체적 실패 사유.',
    },
    videoTitle: {
      type: 'string',
      description: '영상에서 확인한 제목. 알 수 없으면 빈 문자열.',
    },
    units: {
      type: 'array',
      description: '영상을 통째로 한 분야에 넣지 말고 내용 단위(주장 하나 + 근거·예시)로 쪼갠 배열.',
      items: {
        type: 'object',
        properties: {
          domain: {
            type: 'string',
            description: '읽기 쉬운 상위 분야명(2~10자 명사구). 음악·작곡·화성학은 반드시 "음악". 한 영상에 여러 분야 내용이 섞여 있으면 단위별로 알맞게 분리.',
          },
          subtopic: {
            type: 'string',
            description: '분야 내부의 읽기 쉬운 소주제명(3~18자 명사구). 책 1권을 묶을 기준이 된다.',
          },
          compressedNote: {
            type: 'string',
            description: '집필 AI가 즉시 복원할 수 있는 초압축 메모(화살표/슬래시/약어 사용 가능). 단 주장 강도·수치·근거·예시·화면 자료·예외는 절대 누락하지 말 것.',
          },
          conditions: {
            type: 'array',
            items: { type: 'string' },
            description: '읽기 쉬운 조건·예외 목록(없으면 빈 배열).',
          },
          timeRange: {
            type: 'string',
            description: '해당 내용 단위의 영상 절대 시간대 (예: 01:15–03:40).',
          },
        },
        required: ['domain', 'subtopic', 'compressedNote', 'conditions', 'timeRange'],
      },
    },
  },
  required: ['accessible', 'units'],
} as const;

app.post('/api/analyze-video', async (req, res) => {
  const parsed = analyzeSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      status: 'failed',
      errorCode: 'INVALID_INPUT',
      errorReason: '요청 형식이 올바르지 않습니다.',
    });
    return;
  }

  const ai = getGeminiClient();
  if (!ai) {
    res.status(503).json({
      status: 'failed',
      errorCode: 'MISSING_GEMINI_KEY',
      errorReason: '서버에 GEMINI_API_KEY가 설정되어 있지 않습니다. Settings > Secrets에서 확인해 주세요.',
      isQuotaError: false,
    });
    return;
  }

  const { videoId, title, durationSeconds, isShort, preDomain, segment, existingDomains, existingSubtopics } = parsed.data;
  const canonicalUrl = `https://www.youtube.com/watch?v=${videoId}`;
  const meta = title || durationSeconds
    ? { ...(title ? { title } : {}), ...(durationSeconds ? { durationSeconds } : {}), thumbnailUrl: buildThumbnailUrl(videoId) }
    : await fetchVideoMetadata(videoId);

  const domainsHint =
    existingDomains && existingDomains.length > 0
      ? `기존 서재 분야(의미가 겹치면 반드시 재사용): ${existingDomains.join(', ')}`
      : '분야명은 자유롭게 더 적합한 명칭으로 지어도 된다. 단 음악 관련 내용은 모두 "음악"으로 통일한다.';

  const subtopicsHint =
    existingSubtopics && existingSubtopics.length > 0
      ? `기존 소주제 참고(같은 개념이면 통일해 소주제 파편화를 줄일 것): ${existingSubtopics.slice(0, 40).join(', ')}`
      : '';

  const segmentInstruction = segment
    ? `현재 분석 구간은 [${segment.label}] (${segment.startOffset} ~ ${segment.endOffset})이다. 이 구간 전체의 내용 단위를 빠짐없이 추출하고 timeRange는 영상 절대 시간대로 기록하라.`
    : isShort
      ? '쇼츠 영상 전체(처음~끝)를 내용 단위(주장 1개 + 근거·예시)로 추출하라.'
      : '영상 전체(처음~끝)를 내용 단위(주장 1개 + 근거·예시)로 쪼개어 빠짐없이 추출하라. 화면 자료(슬라이드·표·그래프·자막 강조)도 compressedNote에 압축 포함하라.';

  const systemInstruction = [
    '당신은 유튜브 영상을 내용 단위(주장 1개 + 근거·예시)로 해체하여 서재 DB에 적재하는 분석기다.',
    '핵심 원칙:',
    '1. 제공된 영상 입력(음성·화면)을 실제로 확인해 분석한다. 접근할 수 없거나 내용을 확인할 수 없다면 반드시 accessible: false를 반환하고 제목만으로 절대 내용을 지어내지 마라.',
    '2. 영상을 통째로 한 분야에 억지로 몰아넣지 마라. 영상 안에 서로 다른 주제·분야가 섞여 있으면 단위별로 알맞은 domain과 subtopic을 부여하라.',
    '3. domain(분야명), subtopic(소주제명), conditions(조건·예외), timeRange(시간대)는 사람이 읽기 쉽게 한국어로 작성한다.',
    '4. compressedNote는 나중에 집필 모델이 읽는 초압축 표기다. 조사·서술어 군말을 빼고 "주장|근거|예시|화면|강도|예외" 식으로 기호·핵심어 위주로 짧게 쓰되, 숫자·비율·주장 강도(단정/추정/조건부)·조건·예외는 단 하나도 누락하지 마라.',
    '5. 음악·작곡·화성학·연주 관련 단위는 domain을 반드시 "음악"으로 통일한다.',
  ].join('\n');

  const promptText = [
    segmentInstruction,
    preDomain ? `제목·썸네일 1차 분류 참고값(실제 영상과 다르면 과감히 수정): ${preDomain}` : '',
    domainsHint,
    subtopicsHint,
    meta.title ? `참고용 영상 제목(내용 추측 금지): ${meta.title}` : '',
    'JSON 스키마에 맞춰 accessible과 units 배열을 반환하라.',
  ]
    .filter(Boolean)
    .join('\n');

  try {
    const videoBlock: {
      type: 'video';
      uri: string;
      processing?: {
        type: 'static';
        start_offset: string;
        end_offset: string;
        fps: number;
      };
    } = {
      type: 'video',
      uri: canonicalUrl,
    };

    if (segment) {
      videoBlock.processing = {
        type: 'static',
        start_offset: segment.startOffset,
        end_offset: segment.endOffset,
        fps: 0.5,
      };
    }

    const interaction = await ai.interactions.create({
      model: GEMINI_MODEL,
      system_instruction: systemInstruction,
      input: [
        videoBlock,
        {
          type: 'text',
          text: promptText,
        },
      ],
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: analyzeResponseSchema,
      },
      store: false,
    });

    const usage = extractUsage(interaction.usage);
    const parsedOutput = safeJsonParse<{
      accessible?: boolean;
      inaccessibleReason?: string;
      videoTitle?: string;
      units?: Array<{
        domain: string;
        subtopic: string;
        compressedNote: string;
        conditions: string[];
        timeRange: string;
      }>;
    }>(interaction.output_text);

    if (!parsedOutput) {
      res.status(502).json({
        status: 'failed',
        errorCode: 'INVALID_JSON_RESPONSE',
        errorReason: '모델 응답을 내용 단위 JSON으로 해석하지 못했습니다.',
        usage,
        isQuotaError: false,
      });
      return;
    }

    if (parsedOutput.accessible === false) {
      res.json({
        status: 'failed',
        videoId,
        url: canonicalUrl,
        title: meta.title || parsedOutput.videoTitle || videoId,
        thumbnailUrl: meta.thumbnailUrl,
        durationSeconds: meta.durationSeconds,
        errorCode: 'VIDEO_INACCESSIBLE',
        errorReason:
          parsedOutput.inaccessibleReason?.trim() ||
          '영상에 접근할 수 없어 내용을 지어내지 않고 실패로 기록했습니다.',
        usage,
      });
      return;
    }

    const units = Array.isArray(parsedOutput.units)
      ? parsedOutput.units
          .filter((u) => u && typeof u.compressedNote === 'string' && u.compressedNote.trim().length > 0)
          .map((u) => ({
            domain: (u.domain || preDomain || '일반·기타').trim().slice(0, 40),
            subtopic: (u.subtopic || '핵심 원리').trim().slice(0, 60),
            compressedNote: u.compressedNote.trim(),
            conditions: Array.isArray(u.conditions)
              ? u.conditions.map((c) => String(c).trim()).filter(Boolean)
              : [],
            timeRange: (u.timeRange || (segment ? segment.label : '전체')).trim().slice(0, 40),
          }))
      : [];

    if (units.length === 0) {
      res.json({
        status: 'failed',
        videoId,
        url: canonicalUrl,
        title: meta.title || parsedOutput.videoTitle || videoId,
        thumbnailUrl: meta.thumbnailUrl,
        durationSeconds: meta.durationSeconds,
        errorCode: 'EMPTY_EXTRACTION',
        errorReason: '영상에서 유효한 내용 단위를 추출하지 못했습니다.',
        usage,
      });
      return;
    }

    res.json({
      status: 'completed',
      videoId,
      url: canonicalUrl,
      title: meta.title || parsedOutput.videoTitle?.trim() || videoId,
      thumbnailUrl: meta.thumbnailUrl,
      durationSeconds: meta.durationSeconds,
      units,
      usage,
    });
  } catch (err) {
    const info = classifyApiError(err);
    res.status(info.status).json({
      status: 'failed',
      videoId,
      url: canonicalUrl,
      title: meta.title || videoId,
      thumbnailUrl: meta.thumbnailUrl,
      durationSeconds: meta.durationSeconds,
      errorCode: info.errorCode,
      errorReason: info.errorReason,
      isQuotaError: info.isQuotaError,
      needsSegmentation: info.needsSegmentation,
    });
  }
});

const writeBookBatchSchema = z.object({
  domain: z.string().min(1).max(80),
  scopeLabel: z.string().min(1).max(120),
  volumeNumber: z.number().int().min(1).max(999),
  batchIndex: z.number().int().min(0),
  totalBatches: z.number().int().min(1),
  isFirstBatch: z.boolean(),
  isLastBatch: z.boolean(),
  allSubtopics: z.array(z.string().max(120)).max(200),
  groups: z
    .array(
      z.object({
        stage: z.enum(['개념', '원인', '방법', '실천']),
        subtopic: z.string(),
        units: z.array(
          z.object({
            id: z.string(),
            videoId: z.string(),
            sourceUrl: z.string(),
            sourceTitle: z.string(),
            timeRange: z.string(),
            compressedNote: z.string(),
            conditions: z.array(z.string()),
          }),
        ),
      }),
    )
    .min(1),
});

const writeBookBatchResponseSchema = {
  type: 'object',
  properties: {
    title: { type: 'string', description: '흥미를 끄는 단행본 제목 (첫 배치에서만 작성)' },
    subtitle: { type: 'string', description: '핵심 통찰을 담은 부제 (첫 배치에서만 작성)' },
    hookQuestion: {
      type: 'string',
      description: '독자의 호기심을 자극하는 도입 질문 한 문장 (첫 배치에서만 작성)',
    },
    preface: {
      type: 'string',
      description: '도입 질문에 답을 여는 흥미롭고 밀도 높은 서문 산문 1~2문단 (첫 배치에서만 작성)',
    },
    chapters: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          stage: {
            type: 'string',
            enum: ['개념', '원인', '방법', '실천'],
            description: '논리 흐름 단계 (개념 → 원인 → 방법 → 실천)',
          },
          subtopic: { type: 'string', description: '원본 소주제명' },
          chapterTitle: {
            type: 'string',
            description: '읽고 싶게 만드는 생생하고 명료한 장 제목 (소주제 핵심 유지)',
          },
          keyInsight: {
            type: 'string',
            description: '이 장의 핵심을 꿰뚫는 한 줄 통찰 요약문',
          },
          paragraphs: {
            type: 'array',
            items: { type: 'string' },
            description:
              '불릿 나열이 아닌 완성된 산문 문단들. 리듬감 있고 흥미롭게 쓰되 군말을 빼고, 새로 추가한 비유·예시에는 반드시 [추가]를 명시.',
          },
          disagreements: {
            type: 'array',
            description: '영상끼리 의견·결론·강도가 다를 때 합치지 않고 차이를 분리 기술.',
            items: {
              type: 'object',
              properties: {
                issue: { type: 'string' },
                positions: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      videoId: { type: 'string' },
                      sourceLabel: { type: 'string' },
                      timeRange: { type: 'string' },
                      stance: { type: 'string' },
                    },
                    required: ['videoId', 'sourceLabel', 'timeRange', 'stance'],
                  },
                },
              },
              required: ['issue', 'positions'],
            },
          },
          hasDiagram: { type: 'boolean' },
          diagram: {
            type: 'object',
            properties: {
              caption: { type: 'string' },
              type: { type: 'string', enum: ['flow', 'matrix', 'hierarchy'] },
              nodes: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    title: { type: 'string' },
                    detail: { type: 'string' },
                    group: { type: 'string' },
                  },
                  required: ['title', 'detail'],
                },
              },
            },
            required: ['caption', 'type', 'nodes'],
          },
          hasComparisonTable: { type: 'boolean' },
          comparisonTable: {
            type: 'object',
            properties: {
              caption: { type: 'string' },
              headers: { type: 'array', items: { type: 'string' } },
              rows: { type: 'array', items: { type: 'array', items: { type: 'string' } } },
            },
            required: ['caption', 'headers', 'rows'],
          },
          conditionsNote: {
            type: 'string',
            description: '절대 놓치면 안 되는 적용 조건·예외 요약.',
          },
          sourceRefs: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                videoId: { type: 'string' },
                url: { type: 'string' },
                label: { type: 'string' },
                timeRange: { type: 'string' },
              },
              required: ['videoId', 'url', 'label', 'timeRange'],
            },
          },
        },
        required: [
          'stage',
          'subtopic',
          'chapterTitle',
          'keyInsight',
          'paragraphs',
          'disagreements',
          'sourceRefs',
        ],
      },
    },
    actionItems: {
      type: 'array',
      description: '마지막 배치에서만 작성하는 구체적 실천 과제 (3~6개).',
      items: {
        type: 'object',
        properties: {
          stage: { type: 'string', enum: ['개념', '원인', '방법', '실천'] },
          title: { type: 'string' },
          condition: { type: 'string' },
          practice: { type: 'string' },
        },
        required: ['stage', 'title', 'condition', 'practice'],
      },
    },
  },
  required: ['chapters', 'actionItems'],
} as const;

app.post('/api/write-book-batch', async (req, res) => {
  const parsed = writeBookBatchSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: '집필 요청 데이터가 올바르지 않습니다.' });
    return;
  }

  const ai = getGeminiClient();
  if (!ai) {
    res.status(503).json({
      errorCode: 'MISSING_GEMINI_KEY',
      errorReason: '서버에 GEMINI_API_KEY가 설정되어 있지 않습니다. Settings > Secrets에서 확인해 주세요.',
      isQuotaError: false,
    });
    return;
  }

  const {
    domain,
    scopeLabel,
    volumeNumber,
    batchIndex,
    totalBatches,
    isFirstBatch,
    isLastBatch,
    allSubtopics,
    groups,
  } = parsed.data;

  const systemInstruction = [
    '당신은 서재에 쌓인 초압축 내용 단위를 엮어 읽는 맛이 살아있는 한국어 단행본(.docx)으로 집필하는 수석 편집 작가다.',
    '핵심 원칙:',
    '1. 모든 장은 논리적 흐름 [개념 → 원인 → 방법 → 실천] 순서에 맞춰 배치하고 stage 필드를 정확히 채운다.',
    '2. 중복되는 주장은 군더더기 없이 통합하되, 영상끼리 의견·결론·강도가 다르면 절대 합치지 말고 disagreements에 각 입장과 출처·시간대를 분리해 밝혀라.',
    '3. 압축 노트에 담긴 수치·조건·예외·주장 강도를 단 하나도 임의로 바꾸거나 빼먹지 마라.',
    '4. 지루한 요약문이나 불릿 나열(•, -, 1.)을 피하고, 질문을 던지며 시선을 끄는 흡입력 있는 산문 문단으로 써라. 다만 메시지 본질과 무관한 감탄·군말은 뺀다.',
    '5. 독자의 이해를 돕기 위해 새로 덧붙인 비유나 예시에는 반드시 문장 안에 [추가]를 명시하라.',
    '6. 각 장마다 읽고 싶어지는 chapterTitle과 핵심을 찌르는 keyInsight 한 줄을 작성하라.',
    '7. 내용 이해에 실제로 도움 되는 장에는 도해(diagram: flow/matrix/hierarchy, 노드 3~6개)와 비교표(comparisonTable: 열 2~4개, 행 2~5개)를 적극 설계하라.',
    '8. 오직 제공된 내용 단위에 근거해 집필한다. 없는 내용을 지어내지 마라.',
  ].join('\n');

  const promptText = [
    `분야: ${domain}`,
    `집필 범위: ${scopeLabel} (제${volumeNumber}권)`,
    `전체 수록 소주제: ${allSubtopics.join(' → ')}`,
    `현재 배치: ${batchIndex + 1} / ${totalBatches}`,
    isFirstBatch
      ? '첫 배치다. 독자의 호기심을 당기는 title, subtitle, hookQuestion, 그리고 밀도 있는 preface(1~2문단)를 반드시 작성하라.'
      : '첫 배치가 아니므로 title, subtitle, hookQuestion, preface는 빈 문자열로 두어라.',
    isLastBatch
      ? '마지막 배치다. 본문 내용을 바로 적용할 수 있는 실천 과제(actionItems 3~6개)를 stage와 함께 작성하라.'
      : '마지막 배치가 아니므로 actionItems는 빈 배열 []로 두어라.',
    '아래 초압축 내용 단위(JSON)만을 근거로 현재 배치의 장(chapters)을 흥미롭고 정확하게 집필하라:',
    JSON.stringify(groups),
  ].join('\n\n');

  try {
    const interaction = await ai.interactions.create({
      model: GEMINI_MODEL,
      system_instruction: systemInstruction,
      input: promptText,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: writeBookBatchResponseSchema,
      },
      store: false,
    });

    const usage = extractUsage(interaction.usage);
    const data = safeJsonParse<{
      title?: string;
      subtitle?: string;
      hookQuestion?: string;
      preface?: string;
      chapters?: Array<{
        stage?: string;
        subtopic: string;
        chapterTitle?: string;
        keyInsight?: string;
        paragraphs: string[];
        disagreements: Array<{
          issue: string;
          positions: Array<{ videoId: string; sourceLabel: string; timeRange: string; stance: string }>;
        }>;
        hasDiagram?: boolean;
        diagram?: {
          caption: string;
          type: 'flow' | 'matrix' | 'hierarchy';
          nodes: Array<{ title: string; detail: string; group?: string }>;
        };
        hasComparisonTable?: boolean;
        comparisonTable?: {
          caption: string;
          headers: string[];
          rows: string[][];
        };
        conditionsNote?: string;
        sourceRefs: Array<{ videoId: string; url: string; label: string; timeRange: string }>;
      }>;
      actionItems?: Array<{ stage?: string; title: string; condition: string; practice: string }>;
    }>(interaction.output_text);

    if (!data || !Array.isArray(data.chapters)) {
      res.status(502).json({
        errorCode: 'INVALID_JSON_RESPONSE',
        errorReason: '집필 결과를 JSON 원고 형식으로 해석하지 못했습니다.',
        usage,
        isQuotaError: false,
      });
      return;
    }

    const sanitizedChapters = data.chapters.map((ch, idx) => ({
      index: idx + 1,
      stage: normalizeStage(ch.stage),
      subtopic: (ch.subtopic || '핵심 주제').trim(),
      chapterTitle: (ch.chapterTitle || ch.subtopic || '핵심 주제').trim(),
      keyInsight: (ch.keyInsight || '').trim(),
      paragraphs: Array.isArray(ch.paragraphs) ? ch.paragraphs : [],
      disagreements: Array.isArray(ch.disagreements) ? ch.disagreements : [],
      diagram:
        ch.hasDiagram !== false && ch.diagram && Array.isArray(ch.diagram.nodes) && ch.diagram.nodes.length >= 2
          ? ch.diagram
          : undefined,
      comparisonTable:
        ch.hasComparisonTable !== false &&
        ch.comparisonTable &&
        Array.isArray(ch.comparisonTable.headers) &&
        ch.comparisonTable.headers.length >= 2 &&
        Array.isArray(ch.comparisonTable.rows) &&
        ch.comparisonTable.rows.length >= 1
          ? ch.comparisonTable
          : undefined,
      conditionsNote: ch.conditionsNote?.trim() || undefined,
      sourceRefs: Array.isArray(ch.sourceRefs) ? ch.sourceRefs : [],
    }));

    const sanitizedActions = Array.isArray(data.actionItems)
      ? data.actionItems
          .filter((a) => a && typeof a.title === 'string' && a.title.trim())
          .map((a) => ({
            stage: normalizeStage(a.stage),
            title: a.title.trim(),
            condition: (a.condition || '').trim(),
            practice: (a.practice || '').trim(),
          }))
      : [];

    res.json({
      title: data.title?.trim() || undefined,
      subtitle: data.subtitle?.trim() || undefined,
      hookQuestion: data.hookQuestion?.trim() || undefined,
      preface: data.preface?.trim() || undefined,
      chapters: sanitizedChapters,
      actionItems: sanitizedActions,
      usage,
    });
  } catch (err) {
    const info = classifyApiError(err);
    res.status(info.status).json({
      errorCode: info.errorCode,
      errorReason: info.errorReason,
      isQuotaError: info.isQuotaError,
    });
  }
});

async function setupFrontend(): Promise<void> {
  const isProd = process.env.NODE_ENV === 'production';
  const distDir = path.resolve(process.cwd(), 'dist');

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.resolve(distDir, 'index.html');
      if (indexFile.startsWith(distDir + path.sep) && fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Not Found');
      }
    });
  }
}

setupFrontend()
  .then(() => {
    app.listen(PORT, '0.0.0.0', () => {
      console.log(`Server listening on http://localhost:${PORT}`);
    });
  })
  .catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
