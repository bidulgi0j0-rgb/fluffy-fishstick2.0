import { createStorageBatch } from './storageBatch';
import { runOrderedVideoPool } from './collection';
import test from 'node:test';
import assert from 'node:assert/strict';
import { INITIAL_YOUTUBE_URLS } from '../data/initialUrls';
import {
  buildThumbnailUrl,
  buildVideoSegments,
  extractYouTubeInfo,
  parseYouTubeUrlLines,
} from './youtube';
import {
  addTokenUsage,
  buildDomainSummaries,
  createInitialTokenState,
  deduplicateUnits,
  exportLibraryBackup,
  hasQuotaReached,
  isMusicDomain,
  markUnitsIncluded,
  mergeTwoDomains,
  renameDomain,
  upsertDomain,
  validateLibraryBackup,
} from './library';
import {
  assembleBookRecord,
  batchSubtopicGroupsForApi,
  countAddedAnalogies,
  countDisagreements,
  groupUnitsForWriting,
  packVolumeByTokenBudget,
} from './bookPlanner';
import type { ContentUnit, DomainCategory, VideoRecord } from '../types';

test('new INITIAL_YOUTUBE_URLS parses cleanly without invalid lines', () => {
  const summary = parseYouTubeUrlLines(INITIAL_YOUTUBE_URLS);
  assert.equal(summary.invalidLines.length, 0);
  assert.ok(summary.uniqueVideos.length > 100);
  assert.equal(summary.totalLines, summary.uniqueVideos.length + summary.duplicateVideoIds.length);
  assert.equal(
    buildThumbnailUrl('5ZXNmaxhStg'),
    'https://i.ytimg.com/vi/5ZXNmaxhStg/hqdefault.jpg',
  );
  assert.equal(extractYouTubeInfo('https://www.youtube.com/watch?v=5ZXNmaxhStg').videoId, '5ZXNmaxhStg');
});

test('upsertDomain merges similar labels and marks 음악 as whole-domain exception', () => {
  let domains: Record<string, DomainCategory> = {};

  let r1 = upsertDomain(domains, '습관·실행력');
  domains = r1.domains;
  assert.equal(r1.canonicalName, '습관·실행력');
  assert.equal(domains['습관·실행력'].isWholeDomainException, false);

  // Near-duplicate merges into existing domain
  let r2 = upsertDomain(domains, '습관');
  domains = r2.domains;
  assert.equal(r2.canonicalName, '습관·실행력');
  assert.ok(domains['습관·실행력'].aliases.includes('습관'));

  // Music exception merges variants into one 음악 domain
  let r3 = upsertDomain(domains, '음악 이론 및 작곡');
  domains = r3.domains;
  assert.equal(r3.canonicalName, '음악');
  assert.equal(domains['음악'].isWholeDomainException, true);
  assert.equal(isMusicDomain('음악'), true);
  assert.equal(isMusicDomain('사회성'), false);
});

test('buildDomainSummaries tracks total/unincluded counts per domain and subtopic', () => {
  const units: ContentUnit[] = [
    {
      id: 'v1_1',
      videoId: 'vidAAAAAAAA',
      domain: '인간관계',
      subtopic: '경청의 기술',
      compressedNote: 'C: 질문>조언 | cond: 초기 라포 형성 전',
      conditions: ['초기 라포 형성 전'],
      sourceUrl: 'https://www.youtube.com/watch?v=vidAAAAAAAA',
      sourceTitle: '영상 A',
      timeRange: '00:30–02:10',
      included: false,
      createdAt: '2027-01-01T00:00:00Z',
    },
    {
      id: 'v1_2',
      videoId: 'vidAAAAAAAA',
      domain: '인간관계',
      subtopic: '경청의 기술',
      compressedNote: 'C: 요약 재진술 효과 | cond: 감정 격화 시',
      conditions: ['감정 격화 시'],
      sourceUrl: 'https://www.youtube.com/watch?v=vidAAAAAAAA',
      sourceTitle: '영상 A',
      timeRange: '02:15–03:40',
      included: true,
      includedBookId: 'book_1',
      createdAt: '2027-01-01T00:00:00Z',
    },
    {
      id: 'v1_3',
      videoId: 'vidBBBBBBBB',
      domain: '음악',
      subtopic: '화성학 기초',
      compressedNote: 'C: II-V-I 긴장 해소',
      conditions: [],
      sourceUrl: 'https://www.youtube.com/watch?v=vidBBBBBBBB',
      sourceTitle: '영상 B',
      timeRange: '01:00–02:00',
      included: false,
      createdAt: '2027-01-01T00:00:00Z',
    },
  ];

  const domains: Record<string, DomainCategory> = {
    인간관계: {
      name: '인간관계',
      aliases: [],
      isWholeDomainException: false,
      createdAt: '2027-01-01T00:00:00Z',
      updatedAt: '2027-01-01T00:00:00Z',
      bookCount: 1,
    },
    음악: {
      name: '음악',
      aliases: [],
      isWholeDomainException: true,
      createdAt: '2027-01-01T00:00:00Z',
      updatedAt: '2027-01-01T00:00:00Z',
      bookCount: 0,
    },
  };

  const summaries = buildDomainSummaries(deduplicateUnits(units), domains);
  assert.equal(summaries.length, 2);

  const rel = summaries.find((s) => s.domain === '인간관계');
  assert.ok(rel);
  assert.equal(rel.totalUnits, 2);
  assert.equal(rel.unincludedUnits, 1);
  assert.equal(rel.subtopics[0].subtopic, '경청의 기술');
  assert.equal(rel.subtopics[0].unincludedUnits, 1);

  const mus = summaries.find((s) => s.domain === '음악');
  assert.ok(mus);
  assert.equal(mus.isWholeDomainException, true);

  // Manual domain merge moves units cleanly
  const merged = mergeTwoDomains(
    { ...domains, 소통: { name: '소통', aliases: [], isWholeDomainException: false, createdAt: '', updatedAt: '', bookCount: 0 } },
    [...units, { ...units[0], id: 'v2_1', domain: '소통' }],
    '소통',
    '인간관계',
  );
  assert.equal(merged.domains['소통'], undefined);
  assert.ok(merged.domains['인간관계'].aliases.includes('소통'));
  assert.equal(merged.units.filter((u) => u.domain === '인간관계').length, 3);
});

test('bookPlanner sorts 개념→원인→방법→실천, respects token budget, and leaves excess 미수록', () => {
  const mkUnit = (id: string, subtopic: string, note: string): ContentUnit => ({
    id,
    videoId: `vid_${id.slice(0, 7)}`,
    domain: '습관·실행력',
    subtopic,
    compressedNote: note,
    conditions: ['조건 보존'],
    sourceUrl: `https://www.youtube.com/watch?v=vid_${id.slice(0, 7)}`,
    sourceTitle: `영상 ${id}`,
    timeRange: '00:00–02:00',
    included: false,
    createdAt: '2027-01-01T00:00:00Z',
  });

  const units = [
    mkUnit('1', '매일 루틴 실천', '실천 체크리스트 ' + '가'.repeat(600)),
    mkUnit('2', '집중력 저하 원인', '뇌 도파민 메커니즘 ' + '나'.repeat(600)),
    mkUnit('3', '습관의 정의', '행동 자동화 개념 ' + '다'.repeat(600)),
    mkUnit('4', '환경 설계 방법', '마찰 감소 전략 ' + '라'.repeat(600)),
  ];

  const grouped = groupUnitsForWriting(units);
  assert.deepEqual(
    grouped.map((g) => g.stage),
    ['개념', '원인', '방법', '실천'],
  );

  // Tight budget fits only the first 2 complete subtopics, deferring the rest cleanly
  const plan = packVolumeByTokenBudget(grouped, 8500);
  assert.equal(plan.includedGroups.length, 2);
  assert.equal(plan.includedGroups[0].stage, '개념');
  assert.equal(plan.includedGroups[1].stage, '원인');
  assert.equal(plan.deferredUnits.length, 2);

  const afterMark = markUnitsIncluded(units, plan.includedUnitIds, 'book_vol1');
  assert.equal(afterMark.filter((u) => u.included).length, 2);
  assert.equal(afterMark.filter((u) => !u.included).length, 2);

  const batches = batchSubtopicGroupsForApi(plan.includedGroups, 10, 1);
  assert.equal(batches.length, 2);

  const book = assembleBookRecord({
    domain: '습관·실행력',
    scopeLabel: '습관·실행력 제1권',
    volumeNumber: 1,
    includedUnits: plan.includedGroups.flatMap((g) => g.units),
    remainingUnincludedCount: plan.deferredUnits.length,
    batchResults: [
      {
        title: '습관의 작동 원리',
        subtitle: '개념과 원인 편',
        hookQuestion: '왜 결심은 사흘 만에 무너지는가?',
        preface: '서문',
        chapters: [
          {
            index: 1,
            stage: '원인',
            subtopic: '집중력 저하 원인',
            chapterTitle: '주의력이 흩어지는 이유',
            keyInsight: '의지력이 아니라 환경 자극이 먼저 작동한다.',
            paragraphs: ['산문입니다. [추가] 물이 낮은 곳으로 흐르는 것과 같다.'],
            disagreements: [
              {
                issue: '도파민 차단 강도',
                positions: [
                  { videoId: 'v1', sourceLabel: 'A', timeRange: '01:00', stance: '완전 차단' },
                  { videoId: 'v2', sourceLabel: 'B', timeRange: '02:00', stance: '점진 축소' },
                ],
              },
            ],
            sourceRefs: [],
          },
        ],
        actionItems: [{ stage: '실천', title: '알림 차단', condition: '오전', practice: '2시간 비행기 모드' }],
        usage: { inputTokens: 100, outputTokens: 100, thoughtTokens: 0, totalTokens: 200 },
      },
      {
        chapters: [
          {
            index: 1,
            stage: '개념',
            subtopic: '습관의 정의',
            chapterTitle: '습관은 자동화된 의사결정이다',
            keyInsight: '반복이 에너지 비용을 줄인다.',
            paragraphs: ['개념 산문입니다.'],
            disagreements: [],
            sourceRefs: [],
          },
        ],
        actionItems: [],
        usage: { inputTokens: 80, outputTokens: 80, thoughtTokens: 0, totalTokens: 160 },
      },
    ],
  });

  // Chapters are re-sorted 개념 → 원인
  assert.equal(book.chapters[0].stage, '개념');
  assert.equal(book.chapters[1].stage, '원인');
  assert.equal(book.chapters[0].index, 1);
  assert.equal(book.remainingUnincludedCount, 2);
  assert.equal(countAddedAnalogies(book), 1);
  assert.equal(countDisagreements(book), 1);
  assert.equal(book.usage.totalTokens, 360);
});

test('v2 backup round-trip and quota soft-stop work cleanly', () => {
  let state = createInitialTokenState(1000, 20000);
  state = addTokenUsage(state, { inputTokens: 800, outputTokens: 300, totalTokens: 1100 });
  assert.equal(hasQuotaReached(state), true);

  const videos: Record<string, VideoRecord> = {
    '5ZXNmaxhStg': {
      videoId: '5ZXNmaxhStg',
      url: 'https://www.youtube.com/watch?v=5ZXNmaxhStg',
      originalUrl: 'https://www.youtube.com/watch?v=5ZXNmaxhStg',
      isShort: false,
      title: '테스트',
      thumbnailUrl: buildThumbnailUrl('5ZXNmaxhStg'),
      status: 'completed',
      analyzedAt: '2027-01-01T00:00:00Z',
      unitCount: 0,
      usage: { inputTokens: 0, outputTokens: 0, thoughtTokens: 0, totalTokens: 0 },
    },
  };

  const payload = exportLibraryBackup('https://youtu.be/5ZXNmaxhStg', videos, {}, [], [], state);
  const validated = validateLibraryBackup(JSON.parse(JSON.stringify(payload)));
  assert.equal(validated.ok, true);
  if (validated.ok) {
    assert.equal(validated.data.version, 2);
    assert.equal(validated.data.tokenUsage.limitHit, true);
  }

  assert.equal(buildVideoSegments(1200, 600, 10).length, 3);
});

test('renameDomain updates domains, units, videos, books and merges cleanly on duplicate name', () => {
  const now = '2027-01-01T00:00:00Z';
  const domains: Record<string, DomainCategory> = {
    '행동 설계': {
      name: '행동 설계',
      aliases: ['습관'],
      isWholeDomainException: false,
      createdAt: now,
      updatedAt: now,
      bookCount: 1,
    },
    '음악': {
      name: '음악',
      aliases: [],
      isWholeDomainException: true,
      createdAt: now,
      updatedAt: now,
      bookCount: 0,
    },
  };
  const units: ContentUnit[] = [
    {
      id: 'u1',
      videoId: 'v1',
      domain: '행동 설계',
      subtopic: '시작 저항',
      compressedNote: '마찰↓=>실행↑',
      conditions: [],
      sourceUrl: 'https://www.youtube.com/watch?v=v1',
      sourceTitle: '영상1',
      timeRange: '00:10–01:00',
      included: false,
      createdAt: now,
    },
    {
      id: 'u2',
      videoId: 'v2',
      domain: '음악',
      subtopic: '보이싱',
      compressedNote: '3도·7도 최소이동',
      conditions: [],
      sourceUrl: 'https://www.youtube.com/watch?v=v2',
      sourceTitle: '영상2',
      timeRange: '00:20–01:20',
      included: false,
      createdAt: now,
    },
  ];
  const videos: Record<string, VideoRecord> = {
    v1: {
      videoId: 'v1',
      url: 'https://www.youtube.com/watch?v=v1',
      originalUrl: 'https://www.youtube.com/watch?v=v1',
      isShort: false,
      title: '영상1',
      thumbnailUrl: buildThumbnailUrl('5ZXNmaxhStg'),
      preDomain: '행동 설계',
      status: 'completed',
      analyzedAt: now,
      unitCount: 1,
      usage: { inputTokens: 0, outputTokens: 0, thoughtTokens: 0, totalTokens: 0 },
    },
  };
  const books = [
    {
      id: 'b1',
      domain: '행동 설계',
      scopeLabel: '시작 저항',
      volumeNumber: 1,
      title: '테스트 책',
      subtitle: '부제',
      hookQuestion: '질문?',
      createdAt: now,
      includedUnitIds: [],
      remainingUnincludedCount: 0,
      preface: '',
      chapters: [],
      actionItems: [],
      sources: [],
      usage: { inputTokens: 0, outputTokens: 0, thoughtTokens: 0, totalTokens: 0 },
    },
  ];

  // Rename non-exception domain
  const r1 = renameDomain(domains, units, videos, books, '행동 설계', '실행 시스템');
  assert.equal(r1.changed, true);
  assert.equal(r1.merged, false);
  assert.equal(r1.domains['행동 설계'], undefined);
  assert.ok(r1.domains['실행 시스템'].aliases.includes('행동 설계'));
  assert.ok(r1.domains['실행 시스템'].aliases.includes('습관'));
  assert.equal(r1.units[0].domain, '실행 시스템');
  assert.equal(r1.videos.v1.preDomain, '실행 시스템');
  assert.equal(r1.books[0].domain, '실행 시스템');

  // Rename 음악 preserves whole-domain exception
  const r2 = renameDomain(r1.domains, r1.units, r1.videos, r1.books, '음악', '사운드·화성');
  assert.equal(r2.domains['사운드·화성'].isWholeDomainException, true);

  // Renaming into an existing domain merges cleanly
  const r3 = renameDomain(r2.domains, r2.units, r2.videos, r2.books, '사운드·화성', '실행 시스템');
  assert.equal(r3.merged, true);
  assert.equal(r3.units.filter((u) => u.domain === '실행 시스템').length, 2);
});



test('video worker pool keeps records and persistence in source order at widths 2 and 3', async () => {
  for (const width of [2, 3]) {
    const ids = Array.from({ length: 190 }, (_, i) => `v${i}`);
    let active = 0;
    let peak = 0;
    const committed: string[] = [];
    await runOrderedVideoPool(ids.map(videoId => ({ videoId })), [], width, () => false, () => false,
      async ({ videoId }) => {
        active++;
        peak = Math.max(peak, active);
        await new Promise(resolve => setTimeout(resolve, Number(videoId.slice(1)) % 3));
        active--;
        return Number(videoId.slice(1)) % 17 === 0 ? 'failed' : 'completed';
      }, checkpoint => committed.push(...checkpoint.completed), true);
    assert.equal(peak, width);
    assert.deepEqual(committed, ids);
  }
});

test('v2 localStorage writers are batched and pagehide flushes the newest snapshot', async () => {
  const writes: string[] = [];
  const batch = createStorageBatch(snapshot => writes.push(snapshot.rawUrls), 60_000);
  batch.schedule({ rawUrls: 'first', videos: {}, domains: {}, units: [], books: [], tokenUsage: {} });
  batch.schedule({ rawUrls: 'latest', videos: {}, domains: {}, units: [], books: [], tokenUsage: {} });
  assert.deepEqual(writes, []);
  assert.equal(batch.flush(), true);
  assert.deepEqual(writes, ['latest']);
});
