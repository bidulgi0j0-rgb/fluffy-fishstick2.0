import type {
  BackupPayload,
  BookRecord,
  ContentUnit,
  DomainCategory,
  DomainSummary,
  SubtopicBucket,
  TokenUsage,
  TokenUsageState,
  VideoRecord,
} from '../types';

export const DEFAULT_SOFT_TOKEN_LIMIT = 800_000;
export const DEFAULT_BOOK_TOKEN_BUDGET = 120_000;

export function createEmptyUsage(): TokenUsage {
  return {
    inputTokens: 0,
    outputTokens: 0,
    thoughtTokens: 0,
    totalTokens: 0,
  };
}

export function createInitialTokenState(
  softLimitTokens = DEFAULT_SOFT_TOKEN_LIMIT,
  bookTokenBudget = DEFAULT_BOOK_TOKEN_BUDGET,
): TokenUsageState {
  return {
    ...createEmptyUsage(),
    requestCount: 0,
    softLimitTokens,
    bookTokenBudget,
    limitHit: false,
    limitReason: null,
    lastUpdatedAt: null,
  };
}

export function sumUsage(a: TokenUsage, b: TokenUsage): TokenUsage {
  return {
    inputTokens: a.inputTokens + b.inputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
    thoughtTokens: a.thoughtTokens + b.thoughtTokens,
    totalTokens: a.totalTokens + b.totalTokens,
  };
}

export function addTokenUsage(
  current: TokenUsageState,
  delta: Partial<TokenUsage>,
  requestIncrement = 1,
): TokenUsageState {
  const inTok = Number(delta.inputTokens) || 0;
  const outTok = Number(delta.outputTokens) || 0;
  const thoughtTok = Number(delta.thoughtTokens) || 0;
  const totalDelta = Number(delta.totalTokens) || inTok + outTok + thoughtTok;

  const next: TokenUsageState = {
    ...current,
    inputTokens: current.inputTokens + inTok,
    outputTokens: current.outputTokens + outTok,
    thoughtTokens: current.thoughtTokens + thoughtTok,
    totalTokens: current.totalTokens + totalDelta,
    requestCount: current.requestCount + requestIncrement,
    lastUpdatedAt: new Date().toISOString(),
  };

  if (next.softLimitTokens > 0 && next.totalTokens >= next.softLimitTokens) {
    next.limitHit = true;
    next.limitReason = `설정된 토큰 한도(${next.softLimitTokens.toLocaleString('ko-KR')})에 도달하여 자동 일시정지되었습니다.`;
  }

  return next;
}

export function hasQuotaReached(state: TokenUsageState): boolean {
  if (state.limitHit) return true;
  if (state.softLimitTokens > 0 && state.totalTokens >= state.softLimitTokens) return true;
  return false;
}

export function normalizeLabel(raw: string, fallback = '기타'): string {
  const cleaned = raw.trim().replace(/\s+/g, ' ');
  return cleaned || fallback;
}

/**
 * Exception rule: Music-related videos are typically few, so the entire domain
 * is bundled into one book instead of splitting by subtopic.
 */
export function isMusicDomain(name: string): boolean {
  const compact = name.trim().toLowerCase().replace(/\s+/g, '');
  return (
    compact === '음악' ||
    compact.includes('음악') ||
    compact.includes('작곡') ||
    compact.includes('화성학') ||
    compact.includes('music')
  );
}

/**
 * Resolves a candidate domain name against existing categories and aliases
 * so similar labels merge into one cohesive domain instead of fragmenting.
 */
export function resolveCanonicalDomain(
  candidate: string,
  domains: Record<string, DomainCategory>,
): string {
  const cleaned = normalizeLabel(candidate, '일반·기타');
  const norm = (s: string) => s.toLowerCase().replace(/[\s·,/_\-]+/g, '');
  const candNorm = norm(cleaned);

  if (domains[cleaned]) return cleaned;

  for (const cat of Object.values(domains)) {
    if (norm(cat.name) === candNorm) return cat.name;
    if (cat.aliases.some((alias) => norm(alias) === candNorm)) return cat.name;
  }

  // Merge exact music synonyms into one 음악 domain if an existing music domain exists
  if (isMusicDomain(cleaned)) {
    const existingMusic = Object.values(domains).find((d) => d.isWholeDomainException);
    if (existingMusic) return existingMusic.name;
    return '음악';
  }

  // Lightweight substring overlap check for near-duplicate domain names (min length 2)
  if (candNorm.length >= 2) {
    for (const cat of Object.values(domains)) {
      const catNorm = norm(cat.name);
      if (catNorm.length >= 2 && (catNorm.includes(candNorm) || candNorm.includes(catNorm))) {
        return cat.name;
      }
    }
  }

  return cleaned;
}

export function upsertDomain(
  domains: Record<string, DomainCategory>,
  rawName: string,
): { domains: Record<string, DomainCategory>; canonicalName: string } {
  const canonicalName = resolveCanonicalDomain(rawName, domains);
  const cleanedRaw = normalizeLabel(rawName, canonicalName);
  const now = new Date().toISOString();
  const existing = domains[canonicalName];

  if (existing) {
    const aliasSet = new Set(existing.aliases);
    if (cleanedRaw !== canonicalName) aliasSet.add(cleanedRaw);
    return {
      canonicalName,
      domains: {
        ...domains,
        [canonicalName]: {
          ...existing,
          aliases: Array.from(aliasSet),
          updatedAt: now,
        },
      },
    };
  }

  return {
    canonicalName,
    domains: {
      ...domains,
      [canonicalName]: {
        name: canonicalName,
        aliases: cleanedRaw !== canonicalName ? [cleanedRaw] : [],
        isWholeDomainException: isMusicDomain(canonicalName),
        createdAt: now,
        updatedAt: now,
        bookCount: 0,
      },
    },
  };
}

export function deduplicateUnits(units: ContentUnit[]): ContentUnit[] {
  const out: ContentUnit[] = [];
  const seen = new Set<string>();
  for (const unit of units) {
    const key = `${unit.videoId}|${unit.timeRange.trim()}|${unit.compressedNote.trim().replace(/\s+/g, ' ')}`;
    if (!unit.compressedNote.trim() || seen.has(key)) continue;
    seen.add(key);
    out.push(unit);
  }
  return out;
}

export function buildDomainSummaries(
  units: ContentUnit[],
  domains: Record<string, DomainCategory>,
): DomainSummary[] {
  const domainMap = new Map<string, ContentUnit[]>();

  for (const unit of units) {
    const dName = normalizeLabel(unit.domain, '일반·기타');
    const list = domainMap.get(dName) ?? [];
    list.push(unit);
    domainMap.set(dName, list);
  }

  const summaries: DomainSummary[] = [];

  for (const [domain, domainUnits] of domainMap.entries()) {
    const subtopicMap = new Map<string, ContentUnit[]>();
    const domainVideoSet = new Set<string>();
    let unincludedUnits = 0;

    for (const u of domainUnits) {
      domainVideoSet.add(u.videoId);
      if (!u.included) unincludedUnits += 1;
      const stName = normalizeLabel(u.subtopic, '핵심 원리');
      const stList = subtopicMap.get(stName) ?? [];
      stList.push(u);
      subtopicMap.set(stName, stList);
    }

    const subtopics: SubtopicBucket[] = [];
    for (const [subtopic, stUnits] of subtopicMap.entries()) {
      const stVideoSet = new Set<string>();
      let stUnincluded = 0;
      for (const u of stUnits) {
        stVideoSet.add(u.videoId);
        if (!u.included) stUnincluded += 1;
      }
      subtopics.push({
        domain,
        subtopic,
        totalUnits: stUnits.length,
        unincludedUnits: stUnincluded,
        videoIds: Array.from(stVideoSet),
        units: stUnits,
      });
    }

    subtopics.sort(
      (a, b) =>
        b.unincludedUnits - a.unincludedUnits ||
        b.totalUnits - a.totalUnits ||
        a.subtopic.localeCompare(b.subtopic, 'ko'),
    );

    const meta = domains[domain];
    summaries.push({
      domain,
      isWholeDomainException: meta?.isWholeDomainException ?? isMusicDomain(domain),
      totalUnits: domainUnits.length,
      unincludedUnits,
      videoCount: domainVideoSet.size,
      bookCount: meta?.bookCount ?? 0,
      subtopics,
    });
  }

  return summaries.sort(
    (a, b) =>
      b.unincludedUnits - a.unincludedUnits ||
      b.totalUnits - a.totalUnits ||
      a.domain.localeCompare(b.domain, 'ko'),
  );
}

export function markUnitsIncluded(
  units: ContentUnit[],
  includedIds: string[],
  bookId: string,
): ContentUnit[] {
  const idSet = new Set(includedIds);
  return units.map((unit) =>
    idSet.has(unit.id)
      ? {
          ...unit,
          included: true,
          includedBookId: bookId,
        }
      : unit,
  );
}

export function mergeTwoDomains(
  domains: Record<string, DomainCategory>,
  units: ContentUnit[],
  sourceDomain: string,
  targetDomain: string,
): { domains: Record<string, DomainCategory>; units: ContentUnit[] } {
  if (sourceDomain === targetDomain || !domains[sourceDomain] || !domains[targetDomain]) {
    return { domains, units };
  }
  const src = domains[sourceDomain];
  const tgt = domains[targetDomain];
  const aliases = Array.from(new Set([...tgt.aliases, sourceDomain, ...src.aliases])).filter(
    (a) => a !== targetDomain,
  );

  const nextDomains = { ...domains };
  delete nextDomains[sourceDomain];
  nextDomains[targetDomain] = {
    ...tgt,
    aliases,
    isWholeDomainException: tgt.isWholeDomainException || isMusicDomain(targetDomain),
    bookCount: tgt.bookCount + src.bookCount,
    updatedAt: new Date().toISOString(),
  };

  const nextUnits = units.map((u) =>
    u.domain === sourceDomain ? { ...u, domain: targetDomain } : u,
  );

  return { domains: nextDomains, units: nextUnits };
}

export function renameDomain(
  domains: Record<string, DomainCategory>,
  units: ContentUnit[],
  videos: Record<string, VideoRecord>,
  books: BookRecord[],
  oldName: string,
  rawNewName: string,
): {
  changed: boolean;
  merged: boolean;
  newName: string;
  domains: Record<string, DomainCategory>;
  units: ContentUnit[];
  videos: Record<string, VideoRecord>;
  books: BookRecord[];
} {
  const cleanedNew = normalizeLabel(rawNewName, '').slice(0, 40);
  if (!cleanedNew || cleanedNew === oldName) {
    return { changed: false, merged: false, newName: oldName, domains, units, videos, books };
  }

  const now = new Date().toISOString();
  const src: DomainCategory = domains[oldName] ?? {
    name: oldName,
    aliases: [],
    isWholeDomainException: isMusicDomain(oldName),
    createdAt: now,
    updatedAt: now,
    bookCount: 0,
  };
  const existingTarget = domains[cleanedNew];
  const merged = Boolean(existingTarget);

  const nextDomains = { ...domains };
  delete nextDomains[oldName];

  const aliasSet = new Set<string>([
    ...(existingTarget?.aliases ?? []),
    oldName,
    ...src.aliases,
  ]);
  aliasSet.delete(cleanedNew);

  nextDomains[cleanedNew] = {
    name: cleanedNew,
    aliases: Array.from(aliasSet),
    isWholeDomainException:
      Boolean(existingTarget?.isWholeDomainException) ||
      src.isWholeDomainException ||
      isMusicDomain(cleanedNew),
    createdAt: existingTarget?.createdAt ?? src.createdAt,
    updatedAt: now,
    bookCount: (existingTarget?.bookCount ?? 0) + src.bookCount,
  };

  const nextUnits = units.map((u) => (u.domain === oldName ? { ...u, domain: cleanedNew } : u));

  const nextVideos: Record<string, VideoRecord> = { ...videos };
  for (const [vid, rec] of Object.entries(nextVideos)) {
    if (rec.preDomain === oldName) {
      nextVideos[vid] = { ...rec, preDomain: cleanedNew };
    }
  }

  const nextBooks = books.map((b) => (b.domain === oldName ? { ...b, domain: cleanedNew } : b));

  return {
    changed: true,
    merged,
    newName: cleanedNew,
    domains: nextDomains,
    units: nextUnits,
    videos: nextVideos,
    books: nextBooks,
  };
}

export function exportLibraryBackup(
  rawUrls: string,
  videos: Record<string, VideoRecord>,
  domains: Record<string, DomainCategory>,
  units: ContentUnit[],
  books: BookRecord[],
  tokenUsage: TokenUsageState,
): BackupPayload {
  return {
    version: 2,
    exportedAt: new Date().toISOString(),
    rawUrls,
    videos,
    domains,
    units,
    books,
    tokenUsage,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

export function validateLibraryBackup(input: unknown): {
  ok: true;
  data: BackupPayload;
} | {
  ok: false;
  error: string;
} {
  if (!isRecord(input)) {
    return { ok: false, error: '유효한 JSON 객체 형식이 아닙니다.' };
  }

  if (!Array.isArray(input.units) || !isRecord(input.videos)) {
    return { ok: false, error: '새 서재 백업 형식(videos, units)이 아닙니다.' };
  }

  const units: ContentUnit[] = [];
  for (const item of input.units) {
    if (!isRecord(item)) continue;
    if (typeof item.id !== 'string' || typeof item.videoId !== 'string' || typeof item.compressedNote !== 'string') {
      continue;
    }
    units.push({
      id: item.id,
      videoId: item.videoId,
      domain: normalizeLabel(typeof item.domain === 'string' ? item.domain : '', '일반·기타'),
      subtopic: normalizeLabel(typeof item.subtopic === 'string' ? item.subtopic : '', '핵심 원리'),
      compressedNote: item.compressedNote,
      conditions: isStringArray(item.conditions) ? item.conditions : [],
      sourceUrl: typeof item.sourceUrl === 'string' ? item.sourceUrl : `https://www.youtube.com/watch?v=${item.videoId}`,
      sourceTitle: typeof item.sourceTitle === 'string' ? item.sourceTitle : item.videoId,
      timeRange: typeof item.timeRange === 'string' ? item.timeRange : '전체',
      included: Boolean(item.included),
      includedBookId: typeof item.includedBookId === 'string' ? item.includedBookId : undefined,
      createdAt: typeof item.createdAt === 'string' ? item.createdAt : new Date().toISOString(),
    });
  }

  const videos: Record<string, VideoRecord> = {};
  for (const [key, val] of Object.entries(input.videos)) {
    if (!isRecord(val) || typeof val.url !== 'string') continue;
    const status = val.status === 'failed' ? 'failed' : val.status === 'completed' ? 'completed' : null;
    if (!status) continue;
    const videoId = typeof val.videoId === 'string' ? val.videoId : key;
    const rawUsage = isRecord(val.usage) ? val.usage : {};
    videos[videoId] = {
      videoId,
      url: val.url,
      originalUrl: typeof val.originalUrl === 'string' ? val.originalUrl : val.url,
      isShort: Boolean(val.isShort),
      title: typeof val.title === 'string' && val.title.trim() ? val.title : videoId,
      thumbnailUrl:
        typeof val.thumbnailUrl === 'string'
          ? val.thumbnailUrl
          : `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
      preDomain: typeof val.preDomain === 'string' ? val.preDomain : undefined,
      status,
      errorCode: typeof val.errorCode === 'string' ? val.errorCode : undefined,
      errorReason: typeof val.errorReason === 'string' ? val.errorReason : undefined,
      durationSeconds: typeof val.durationSeconds === 'number' ? val.durationSeconds : undefined,
      segmentsAnalyzed: isStringArray(val.segmentsAnalyzed) ? val.segmentsAnalyzed : undefined,
      analyzedAt: typeof val.analyzedAt === 'string' ? val.analyzedAt : new Date().toISOString(),
      unitCount: Number(val.unitCount) || 0,
      usage: {
        inputTokens: Number(rawUsage.inputTokens) || 0,
        outputTokens: Number(rawUsage.outputTokens) || 0,
        thoughtTokens: Number(rawUsage.thoughtTokens) || 0,
        totalTokens: Number(rawUsage.totalTokens) || 0,
      },
    };
  }

  const domains: Record<string, DomainCategory> = {};
  if (isRecord(input.domains)) {
    for (const [key, val] of Object.entries(input.domains)) {
      if (!isRecord(val)) continue;
      const name = typeof val.name === 'string' && val.name.trim() ? val.name.trim() : key;
      domains[name] = {
        name,
        aliases: isStringArray(val.aliases) ? val.aliases : [],
        isWholeDomainException:
          typeof val.isWholeDomainException === 'boolean'
            ? val.isWholeDomainException
            : isMusicDomain(name),
        createdAt: typeof val.createdAt === 'string' ? val.createdAt : new Date().toISOString(),
        updatedAt: typeof val.updatedAt === 'string' ? val.updatedAt : new Date().toISOString(),
        bookCount: Number(val.bookCount) || 0,
      };
    }
  }

  // Ensure every domain referenced by units exists
  for (const unit of units) {
    if (!domains[unit.domain]) {
      domains[unit.domain] = {
        name: unit.domain,
        aliases: [],
        isWholeDomainException: isMusicDomain(unit.domain),
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        bookCount: 0,
      };
    }
  }

  const books = Array.isArray(input.books)
    ? (input.books.filter(
        (b) => isRecord(b) && typeof b.title === 'string' && Array.isArray(b.chapters),
      ) as unknown as BookRecord[])
    : [];

  const rawToken = isRecord(input.tokenUsage) ? input.tokenUsage : {};
  const tokenUsage: TokenUsageState = {
    inputTokens: Number(rawToken.inputTokens) || 0,
    outputTokens: Number(rawToken.outputTokens) || 0,
    thoughtTokens: Number(rawToken.thoughtTokens) || 0,
    totalTokens: Number(rawToken.totalTokens) || 0,
    requestCount: Number(rawToken.requestCount) || 0,
    softLimitTokens:
      typeof rawToken.softLimitTokens === 'number' && rawToken.softLimitTokens > 0
        ? rawToken.softLimitTokens
        : DEFAULT_SOFT_TOKEN_LIMIT,
    bookTokenBudget:
      typeof rawToken.bookTokenBudget === 'number' && rawToken.bookTokenBudget >= 10_000
        ? rawToken.bookTokenBudget
        : DEFAULT_BOOK_TOKEN_BUDGET,
    limitHit: Boolean(rawToken.limitHit),
    limitReason: typeof rawToken.limitReason === 'string' ? rawToken.limitReason : null,
    lastUpdatedAt: typeof rawToken.lastUpdatedAt === 'string' ? rawToken.lastUpdatedAt : null,
  };

  return {
    ok: true,
    data: {
      version: 2,
      exportedAt: typeof input.exportedAt === 'string' ? input.exportedAt : new Date().toISOString(),
      rawUrls: typeof input.rawUrls === 'string' ? input.rawUrls : '',
      videos,
      domains,
      units,
      books,
      tokenUsage,
    },
  };
}
