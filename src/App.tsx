import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { INITIAL_YOUTUBE_URLS } from './data/initialUrls';
import type {
  BookRecord,
  ContentUnit,
  DomainCategory,
  TokenUsage,
  TokenUsageState,
  VideoRecord,
} from './types';
import {
  addTokenUsage,
  buildDomainSummaries,
  createEmptyUsage,
  createInitialTokenState,
  deduplicateUnits,
  exportLibraryBackup,
  hasQuotaReached,
  markUnitsIncluded,
  mergeTwoDomains,
  renameDomain,
  sumUsage,
  upsertDomain,
  validateLibraryBackup,
} from './utils/library';
import {
  assembleBookRecord,
  batchSubtopicGroupsForApi,
  groupUnitsForWriting,
  packVolumeByTokenBudget,
  type BookBatchApiResult,
} from './utils/bookPlanner';
import {
  loadBooks,
  loadDomains,
  loadRawUrls,
  loadTokenUsage,
  loadUnits,
  loadVideos,
  saveBooks,
  saveDomains,
  saveRawUrls,
  saveTokenUsage,
  saveUnits,
  saveVideos,
} from './utils/storage';
import { triggerBlobDownload } from './utils/docxExport';
import { buildThumbnailUrl, buildVideoSegments, parseYouTubeUrlLines } from './utils/youtube';
import { runOrderedVideoPool } from './utils/collection';
import { createStorageBatch } from './utils/storageBatch';
import { LinkCollectorSection } from './components/LinkCollectorSection';
import { LibrarySection } from './components/LibrarySection';
import { TokenQuotaPanel } from './components/TokenQuotaPanel';
import { BookExportPanel } from './components/BookExportPanel';

type ActiveTab = 'collect' | 'library' | 'quota' | 'export';

interface ServerStatus {
  hasGeminiKey: boolean;
  hasYoutubeKey: boolean;
  model: string;
}

interface RawUnitFromApi {
  domain: string;
  subtopic: string;
  compressedNote: string;
  conditions: string[];
  timeRange: string;
}

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('collect');
  const [rawUrls, setRawUrls] = useState<string>(() => loadRawUrls(INITIAL_YOUTUBE_URLS));
  const [videos, setVideos] = useState<Record<string, VideoRecord>>(() => loadVideos());
  const [domains, setDomains] = useState<Record<string, DomainCategory>>(() => loadDomains());
  const [units, setUnits] = useState<ContentUnit[]>(() => loadUnits());
  const [books, setBooks] = useState<BookRecord[]>(() => loadBooks());
  const [tokenUsage, setTokenUsage] = useState<TokenUsageState>(() => loadTokenUsage());

  const [serverStatus, setServerStatus] = useState<ServerStatus>({
    hasGeminiKey: true,
    hasYoutubeKey: false,
    model: 'gemini-helium',
  });

  const [isCollecting, setIsCollecting] = useState(false);
  const [activeVideoId, setActiveVideoId] = useState<string | null>(null);
  const [activeStepLabel, setActiveStepLabel] = useState<string | null>(null);
  const [isExpandingPlaylists, setIsExpandingPlaylists] = useState(false);
  const [playlistMessage, setPlaylistMessage] = useState<string | null>(null);

  const [isWriting, setIsWriting] = useState(false);
  const [writingScopeLabel, setWritingScopeLabel] = useState<string | null>(null);
  const [activeBookId, setActiveBookId] = useState<string | null>(null);
  const [backupMessage, setBackupMessage] = useState<string | null>(null);
  const [globalError, setGlobalError] = useState<string | null>(null);

  const pauseRequestedRef = useRef(false);
  const videosRef = useRef(videos);
  const domainsRef = useRef(domains);
  const unitsRef = useRef(units);
  const tokenRef = useRef(tokenUsage);
  const storageBatchRef = useRef<ReturnType<typeof createStorageBatch> | null>(null);
  if (!storageBatchRef.current) {
    storageBatchRef.current = createStorageBatch((snapshot) => {
      saveRawUrls(snapshot.rawUrls);
      saveVideos(snapshot.videos as Record<string, VideoRecord>);
      saveDomains(snapshot.domains as Record<string, DomainCategory>);
      saveUnits(snapshot.units as ContentUnit[]);
      saveBooks(snapshot.books as BookRecord[]);
      saveTokenUsage(snapshot.tokenUsage as TokenUsageState);
    });
  }
  const storageBatch = storageBatchRef.current;
  useEffect(() => storageBatch.attach(), [storageBatch]);

  useEffect(() => {
    videosRef.current = videos;
    domainsRef.current = domains;
    unitsRef.current = units;
    tokenRef.current = tokenUsage;
    storageBatch.schedule({ rawUrls, videos, domains, units, books, tokenUsage });
  }, [rawUrls, videos, domains, units, books, tokenUsage, storageBatch]);

  useEffect(() => {
    fetch('/api/status')
      .then((r) => (r.ok ? r.json() : null))
      .then((data: ServerStatus | null) => {
        if (data) setServerStatus(data);
      })
      .catch(() => {
        // Keep optimistic default status if transient fetch fails.
      });
  }, []);

  const parsedSummary = useMemo(
    () => parseYouTubeUrlLines(rawUrls, videos),
    [rawUrls, videos],
  );

  const domainSummaries = useMemo(
    () => buildDomainSummaries(units, domains),
    [units, domains],
  );

  const unincludedUnitCount = useMemo(
    () => units.filter((u) => !u.included).length,
    [units],
  );

  const failedVideos = useMemo(
    () => Object.values(videos).filter((v) => v.status === 'failed'),
    [videos],
  );

  const commitTokenDelta = useCallback((delta: Partial<TokenUsage>, requestIncrement = 1) => {
    const next = addTokenUsage(tokenRef.current, delta, requestIncrement);
    tokenRef.current = next;
    setTokenUsage(next);
    return next;
  }, []);

  const markQuotaStop = useCallback((reason: string) => {
    const next: TokenUsageState = {
      ...tokenRef.current,
      limitHit: true,
      limitReason: reason,
      lastUpdatedAt: new Date().toISOString(),
    };
    tokenRef.current = next;
    setTokenUsage(next);
  }, []);

  const handleExpandPlaylists = async () => {
    if (parsedSummary.playlistIds.length === 0) return;
    setIsExpandingPlaylists(true);
    setPlaylistMessage(null);
    try {
      const resp = await fetch('/api/playlist/expand', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ playlistIds: parsedSummary.playlistIds }),
      });
      const data = (await resp.json()) as {
        configured?: boolean;
        expandedUrls?: string[];
        message?: string;
      };
      if (data.expandedUrls && data.expandedUrls.length > 0) {
        const existingSet = new Set(
          rawUrls
            .split(/\r?\n/)
            .map((l) => l.trim())
            .filter(Boolean),
        );
        const added = data.expandedUrls.filter((u) => !existingSet.has(u));
        if (added.length > 0) {
          setRawUrls((prev) => `${prev.trim()}\n${added.join('\n')}`.trim());
        }
      }
      setPlaylistMessage(data.message || '재생목록 확인 완료.');
    } catch {
      setPlaylistMessage('재생목록 조회 요청에 실패했습니다.');
    } finally {
      setIsExpandingPlaylists(false);
    }
  };

  const runCollectionForItems = async (targetItems: typeof parsedSummary.uniqueVideos) => {
    if (targetItems.length === 0 || isCollecting) return;
    if (hasQuotaReached(tokenRef.current)) {
      setGlobalError('토큰 한도에 도달해 일시정지된 상태입니다. 한도 탭에서 확인해 주세요.');
      return;
    }

    setGlobalError(null);
    setIsCollecting(true);
    pauseRequestedRef.current = false;

    try {
      const initialCompleted = targetItems.filter(item => ['completed', 'failed'].includes(videosRef.current[item.videoId]?.status || '')).map(item => item.videoId);
      await runOrderedVideoPool(targetItems, initialCompleted, 3, () => pauseRequestedRef.current, () => hasQuotaReached(tokenRef.current), async (item) => {
        if (pauseRequestedRef.current) return 'paused';
        if (hasQuotaReached(tokenRef.current)) return 'quota';
        if (['completed', 'failed'].includes(videosRef.current[item.videoId]?.status || '')) return 'completed';

        setActiveVideoId(item.videoId);
        setActiveStepLabel('메타·1차 분류');

        let videoTitle = item.videoId;
        let durationSeconds: number | undefined;
        let thumbnailUrl = buildThumbnailUrl(item.videoId);

        // Step 1: Lightweight metadata lookup
        try {
          const metaResp = await fetch('/api/video/meta', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ videoId: item.videoId }),
          });
          if (metaResp.ok) {
            const meta = (await metaResp.json()) as {
              title?: string | null;
              durationSeconds?: number | null;
              thumbnailUrl?: string;
            };
            if (meta.title) videoTitle = meta.title;
            if (meta.durationSeconds) durationSeconds = meta.durationSeconds;
            if (meta.thumbnailUrl) thumbnailUrl = meta.thumbnailUrl;
          }
        } catch {
          // Non-fatal
        }

        let totalVideoUsage = createEmptyUsage();
        let preDomain: string | undefined;

        // Step 2: Cheap title + thumbnail 1st-pass domain classification
        try {
          const preResp = await fetch('/api/preclassify-video', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              videoId: item.videoId,
              title: videoTitle !== item.videoId ? videoTitle : undefined,
              existingDomains: Object.keys(domainsRef.current),
            }),
          });
          const preData = (await preResp.json()) as {
            preDomain?: string | null;
            usage?: TokenUsage;
            isQuotaError?: boolean;
            errorReason?: string;
          };
          if (preData.usage && preData.usage.totalTokens > 0) {
            totalVideoUsage = sumUsage(totalVideoUsage, preData.usage);
            commitTokenDelta(preData.usage, 1);
          }
          if (preData.isQuotaError) {
            markQuotaStop(preData.errorReason || 'API 토큰 한도에 도달했습니다.');
            return 'quota';
          }
          if (preData.preDomain) {
            preDomain = preData.preDomain;
          }
        } catch {
          // Non-fatal: continue directly to video analysis
        }

        if (pauseRequestedRef.current) return 'paused';
        if (hasQuotaReached(tokenRef.current)) return 'quota';

        // Step 3: Full video input -> atomic ContentUnit extraction (segment if long)
        const existingSubtopics = Array.from(new Set(unitsRef.current.map((u) => u.subtopic))).slice(0, 80);

        const analyzeSingleCall = async (segment?: {
          label: string;
          startOffset: string;
          endOffset: string;
        }) => {
          const resp = await fetch('/api/analyze-video', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              videoId: item.videoId,
              title: videoTitle !== item.videoId ? videoTitle : undefined,
              durationSeconds,
              isShort: item.isShort,
              preDomain,
              existingDomains: Object.keys(domainsRef.current),
              existingSubtopics,
              segment,
            }),
          });
          const data = (await resp.json()) as {
            status: 'completed' | 'failed';
            title?: string;
            thumbnailUrl?: string;
            durationSeconds?: number;
            units?: RawUnitFromApi[];
            usage?: TokenUsage;
            errorCode?: string;
            errorReason?: string;
            isQuotaError?: boolean;
            needsSegmentation?: boolean;
          };
          if (data.usage && data.usage.totalTokens > 0) {
            totalVideoUsage = sumUsage(totalVideoUsage, data.usage);
            commitTokenDelta(data.usage, 1);
          }
          return data;
        };

        setActiveStepLabel('영상 단위 분석');
        let rawUnits: RawUnitFromApi[] = [];
        let segmentsAnalyzed: string[] | undefined;
        let failedInfo: { errorCode?: string; errorReason?: string } | null = null;
        let quotaStopped = false;

        const plannedSegments =
          durationSeconds && durationSeconds > 720 ? buildVideoSegments(durationSeconds, 600, 10) : [];

        if (plannedSegments.length > 1) {
          segmentsAnalyzed = [];
          for (const seg of plannedSegments) {
            if (pauseRequestedRef.current || hasQuotaReached(tokenRef.current)) {
              quotaStopped = hasQuotaReached(tokenRef.current);
              break;
            }
            setActiveStepLabel(`구간 ${seg.label}`);
            const segResult = await analyzeSingleCall({
              label: seg.label,
              startOffset: seg.startOffset,
              endOffset: seg.endOffset,
            });
            if (segResult.title && segResult.title !== item.videoId) videoTitle = segResult.title;
            if (segResult.isQuotaError) {
              markQuotaStop(segResult.errorReason || 'API 토큰 한도에 도달했습니다.');
              quotaStopped = true;
              return 'quota';
            }
            if (segResult.status === 'completed' && segResult.units) {
              rawUnits.push(...segResult.units);
              segmentsAnalyzed.push(seg.label);
            } else {
              failedInfo = { errorCode: segResult.errorCode, errorReason: segResult.errorReason };
            }
          }
        } else {
          const result = await analyzeSingleCall();
          if (result.title && result.title !== item.videoId) videoTitle = result.title;
          if (result.thumbnailUrl) thumbnailUrl = result.thumbnailUrl;
          if (result.durationSeconds) durationSeconds = result.durationSeconds;

          if (result.isQuotaError) {
            markQuotaStop(result.errorReason || 'API 토큰 한도에 도달했습니다.');
            quotaStopped = true;
          } else if (result.status === 'completed' && result.units) {
            rawUnits = result.units;
          } else if (result.needsSegmentation) {
            // Fallback split into two 10-minute halves if video exceeded single-call limit
            const fallbackSegs = buildVideoSegments(durationSeconds || 1200, 600, 10);
            segmentsAnalyzed = [];
            for (const seg of fallbackSegs) {
              if (pauseRequestedRef.current || hasQuotaReached(tokenRef.current)) {
                quotaStopped = hasQuotaReached(tokenRef.current);
                break;
              }
              setActiveStepLabel(`분할 ${seg.label}`);
              const segResult = await analyzeSingleCall({
                label: seg.label,
                startOffset: seg.startOffset,
                endOffset: seg.endOffset,
              });
              if (segResult.isQuotaError) {
                markQuotaStop(segResult.errorReason || 'API 토큰 한도에 도달했습니다.');
                quotaStopped = true;
                break;
              }
              if (segResult.status === 'completed' && segResult.units) {
                rawUnits.push(...segResult.units);
                segmentsAnalyzed.push(seg.label);
              }
            }
            if (rawUnits.length === 0 && !quotaStopped) {
              failedInfo = { errorCode: result.errorCode, errorReason: result.errorReason };
            }
          } else {
            failedInfo = { errorCode: result.errorCode, errorReason: result.errorReason };
          }
        }

        if (quotaStopped) return 'quota';

        const now = new Date().toISOString();
        if (rawUnits.length > 0) {
          let nextDomains = domainsRef.current;
          const newUnits: ContentUnit[] = rawUnits.map((ru, idx) => {
            const up = upsertDomain(nextDomains, ru.domain || preDomain || '일반·기타');
            nextDomains = up.domains;
            return {
              id: `unit_${item.videoId}_${Date.now()}_${idx}`,
              videoId: item.videoId,
              domain: up.canonicalName,
              subtopic: ru.subtopic.trim() || '핵심 원리',
              compressedNote: ru.compressedNote.trim(),
              conditions: ru.conditions ?? [],
              sourceUrl: item.url,
              sourceTitle: videoTitle,
              timeRange: ru.timeRange.trim() || '전체',
              included: false,
              createdAt: now,
            };
          });

          const mergedUnits = deduplicateUnits([...unitsRef.current, ...newUnits]);
          domainsRef.current = nextDomains;
          unitsRef.current = mergedUnits;
          setDomains(nextDomains);
          setUnits(mergedUnits);

          const record: VideoRecord = {
            videoId: item.videoId,
            url: item.url,
            originalUrl: item.originalUrl,
            isShort: item.isShort,
            title: videoTitle,
            thumbnailUrl,
            preDomain: preDomain ? upsertDomain(nextDomains, preDomain).canonicalName : undefined,
            status: 'completed',
            durationSeconds,
            segmentsAnalyzed,
            analyzedAt: now,
            unitCount: newUnits.length,
            usage: totalVideoUsage,
          };
          const nextVideos = { ...videosRef.current, [item.videoId]: record };
          videosRef.current = nextVideos;
          setVideos(nextVideos);
          return 'completed';
        } else {
          const failedRecord: VideoRecord = {
            videoId: item.videoId,
            url: item.url,
            originalUrl: item.originalUrl,
            isShort: item.isShort,
            title: videoTitle,
            thumbnailUrl,
            preDomain,
            status: 'failed',
            errorCode: failedInfo?.errorCode || 'ANALYSIS_FAILED',
            errorReason: failedInfo?.errorReason || '영상에 접근할 수 없어 실패로 기록했습니다.',
            durationSeconds,
            analyzedAt: now,
            unitCount: 0,
            usage: totalVideoUsage,
          };
          const nextVideos = { ...videosRef.current, [item.videoId]: failedRecord };
          videosRef.current = nextVideos;
          setVideos(nextVideos);
          return 'failed';
        }
      }, () => {}, true);
    } finally {
      setIsCollecting(false);
      setActiveVideoId(null);
      setActiveStepLabel(null);
    }
  };

  const handleStartCollect = () => {
    const pending = parsedSummary.uniqueVideos.filter(
      (item) => !videosRef.current[item.videoId],
    );
    void runCollectionForItems(pending);
  };

  const handleRetryFailed = () => {
    const failedItems = parsedSummary.uniqueVideos.filter(
      (item) => videosRef.current[item.videoId]?.status === 'failed',
    );
    void runCollectionForItems(failedItems);
  };

  const handlePauseCollect = () => {
    pauseRequestedRef.current = true;
    setActiveStepLabel('일시정지 중…');
  };

  const handleWriteBook = async (domain: string, subtopic?: string) => {
    if (isWriting) return;
    if (hasQuotaReached(tokenRef.current)) {
      setGlobalError('토큰 한도에 도달했습니다. 한도 탭에서 확인 후 이어서 진행하세요.');
      return;
    }

    const isMusicException = Boolean(domainsRef.current[domain]?.isWholeDomainException);
    const scopeLabel = subtopic
      ? subtopic
      : isMusicException
        ? '분야 전체 (음악 예외)'
        : '분야 전체';

    const scopedUnits = unitsRef.current.filter(
      (u) => u.domain === domain && !u.included && (!subtopic || u.subtopic === subtopic),
    );

    if (scopedUnits.length === 0) {
      setGlobalError('해당 범위에 아직 수록되지 않은(미수록) 내용 단위가 없습니다.');
      return;
    }

    const orderedGroups = groupUnitsForWriting(scopedUnits);
    const plan = packVolumeByTokenBudget(orderedGroups, tokenRef.current.bookTokenBudget);
    const batches = batchSubtopicGroupsForApi(plan.includedGroups, 14, 2);

    if (batches.length === 0) {
      setGlobalError('집필할 단위가 예산 계산에서 비어 있습니다.');
      return;
    }

    const existingVolumesForScope = books.filter(
      (b) => b.domain === domain && (b.subtopicFilter ?? '') === (subtopic ?? ''),
    ).length;
    const volumeNumber = existingVolumesForScope + 1;
    const allSubtopics = plan.includedGroups.map((g) => g.subtopic);

    setGlobalError(null);
    setIsWriting(true);
    setWritingScopeLabel(`${domain} · ${scopeLabel} (제${volumeNumber}권)`);

    try {
      const batchResults: BookBatchApiResult[] = [];
      for (let i = 0; i < batches.length; i++) {
        if (hasQuotaReached(tokenRef.current)) {
          setGlobalError('집필 도중 토큰 한도에 도달해 중단했습니다. 한도 설정 후 다시 시도해 주세요.');
          return;
        }

        const resp = await fetch('/api/write-book-batch', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            domain,
            scopeLabel,
            volumeNumber,
            batchIndex: i,
            totalBatches: batches.length,
            isFirstBatch: i === 0,
            isLastBatch: i === batches.length - 1,
            allSubtopics,
            groups: batches[i].map((g) => ({
              stage: g.stage,
              subtopic: g.subtopic,
              units: g.units.map((u) => ({
                id: u.id,
                videoId: u.videoId,
                sourceUrl: u.sourceUrl,
                sourceTitle: u.sourceTitle,
                timeRange: u.timeRange,
                compressedNote: u.compressedNote,
                conditions: u.conditions,
              })),
            })),
          }),
        });

        const data = (await resp.json()) as BookBatchApiResult & {
          errorCode?: string;
          errorReason?: string;
          isQuotaError?: boolean;
        };

        if (data.usage && data.usage.totalTokens > 0) {
          commitTokenDelta(data.usage, 1);
        }

        if (!resp.ok || data.isQuotaError || !Array.isArray(data.chapters)) {
          if (data.isQuotaError) {
            markQuotaStop(data.errorReason || '집필 중 API 토큰 한도에 도달했습니다.');
          }
          setGlobalError(data.errorReason || '원고 집필 중 오류가 발생했습니다.');
          return;
        }

        batchResults.push(data);
      }

      const includedUnitSet = new Set(plan.includedUnitIds);
      const includedUnits = scopedUnits.filter((u) => includedUnitSet.has(u.id));
      const newBook = assembleBookRecord({
        domain,
        scopeLabel,
        subtopicFilter: subtopic,
        volumeNumber,
        includedUnits,
        remainingUnincludedCount: plan.deferredUnits.length,
        batchResults,
      });

      const updatedUnits = markUnitsIncluded(unitsRef.current, plan.includedUnitIds, newBook.id);
      unitsRef.current = updatedUnits;
      setUnits(updatedUnits);

      if (domainsRef.current[domain]) {
        const nextDomains: Record<string, DomainCategory> = {
          ...domainsRef.current,
          [domain]: {
            ...domainsRef.current[domain],
            bookCount: (domainsRef.current[domain].bookCount || 0) + 1,
            updatedAt: new Date().toISOString(),
          },
        };
        domainsRef.current = nextDomains;
        setDomains(nextDomains);
      }

      setBooks((prev) => [newBook, ...prev]);
      setActiveBookId(newBook.id);
      setActiveTab('export');
    } catch {
      setGlobalError('집필 서버와 연결하지 못했습니다. 잠시 후 다시 시도해 주세요.');
    } finally {
      setIsWriting(false);
      setWritingScopeLabel(null);
    }
  };

  const handleRenameDomain = (oldName: string, newName: string) => {
    const result = renameDomain(
      domainsRef.current,
      unitsRef.current,
      videosRef.current,
      books,
      oldName,
      newName,
    );
    if (!result.changed) return;
    domainsRef.current = result.domains;
    unitsRef.current = result.units;
    videosRef.current = result.videos;
    setDomains(result.domains);
    setUnits(result.units);
    setVideos(result.videos);
    setBooks(result.books);
    setBackupMessage(
      result.merged
        ? `'${oldName}' 분야를 기존 '${result.newName}' 분야로 병합했습니다.`
        : `'${oldName}' 분야 이름을 '${result.newName}'(으)로 변경했습니다.`,
    );
  };

  const handleMergeDomains = (sourceDomain: string, targetDomain: string) => {
    const merged = mergeTwoDomains(domainsRef.current, unitsRef.current, sourceDomain, targetDomain);
    domainsRef.current = merged.domains;
    unitsRef.current = merged.units;
    setDomains(merged.domains);
    setUnits(merged.units);
    setBackupMessage(`'${sourceDomain}' 분야의 단위를 '${targetDomain}' 분야로 병합했습니다.`);
  };

  const handleExportBackup = () => {
    storageBatch.flush();
    const payload = exportLibraryBackup(rawUrls, videos, domains, units, books, tokenUsage);
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const dateStamp = new Date().toISOString().slice(0, 10);
    triggerBlobDownload(blob, `서재_백업_${dateStamp}.json`);
    setBackupMessage(`백업 파일을 내려받았습니다. (단위 ${units.length}건, 단행본 ${books.length}권)`);
  };

  const handleImportBackup = async (file: File) => {
    try {
      const text = await file.text();
      const parsedJson = JSON.parse(text) as unknown;
      const validated = validateLibraryBackup(parsedJson);
      if (!validated.ok) {
        setBackupMessage(`가져오기 실패: ${validated.error}`);
        return;
      }
      const d = validated.data;
      setRawUrls(d.rawUrls || INITIAL_YOUTUBE_URLS);
      videosRef.current = d.videos;
      domainsRef.current = d.domains;
      unitsRef.current = d.units;
      tokenRef.current = d.tokenUsage;
      setVideos(d.videos);
      setDomains(d.domains);
      setUnits(d.units);
      setBooks(d.books);
      setTokenUsage(d.tokenUsage);
      setActiveBookId(d.books[0]?.id ?? null);
      setBackupMessage(`백업을 복원했습니다. (영상 ${Object.keys(d.videos).length}편, 단위 ${d.units.length}건, 단행본 ${d.books.length}권)`);
    } catch {
      setBackupMessage('가져오기 실패: 올바른 JSON 파일이 아닙니다.');
    }
  };

  const handleDeleteBook = (id: string) => {
    setBooks((prev) => {
      const next = prev.filter((b) => b.id !== id);
      if (activeBookId === id) {
        setActiveBookId(next[0]?.id ?? null);
      }
      return next;
    });
  };

  const navItems: Array<{ key: ActiveTab; label: string; count?: number }> = [
    { key: 'collect', label: '링크 입력' },
    { key: 'library', label: '분류 서재', count: unincludedUnitCount },
    { key: 'quota', label: '토큰 한도' },
    { key: 'export', label: 'Word 내려받기', count: books.length },
  ];

  return (
    <div className="min-h-screen bg-[#FBF9F5] text-[#1C1917]">
      {/* 3-zone archival editorial header */}
      <header className="sticky top-0 z-20 border-b border-[#E5E0D5] bg-[#FBF9F5]/95 backdrop-blur-sm">
        <div className="mx-auto flex max-w-6xl flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4 sm:px-6 sm:py-3.5">
          <div className="flex items-center justify-between">
            <h1 className="font-serif text-lg font-bold tracking-tight text-[#1C1917] sm:text-xl">
              단행본 편찬실
            </h1>
            <span className="font-mono text-xs tabular-nums text-[#57534E] sm:hidden">
              {tokenUsage.totalTokens.toLocaleString('ko-KR')} tok
            </span>
          </div>

          <nav aria-label="주요 메뉴" className="flex items-center justify-between gap-2 sm:justify-center sm:gap-6">
            {navItems.map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={() => setActiveTab(item.key)}
                className={`shrink-0 whitespace-nowrap border-b-2 pb-1 text-xs font-medium transition-colors sm:text-sm ${
                  activeTab === item.key
                    ? 'border-[#1E3A5F] text-[#1E3A5F]'
                    : 'border-transparent text-[#57534E] hover:text-[#1C1917]'
                }`}
              >
                {item.label}
                {typeof item.count === 'number' && item.count > 0 && (
                  <span className="ml-1 font-mono text-[11px] tabular-nums text-[#78716C]">
                    {item.count}
                  </span>
                )}
              </button>
            ))}
          </nav>

          <div className="hidden shrink-0 font-mono text-xs tabular-nums text-[#57534E] sm:block">
            {tokenUsage.totalTokens.toLocaleString('ko-KR')} tok
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-7 sm:px-6">
        {globalError && (
          <div className="mb-5 flex items-center justify-between gap-3 border border-[#B45309]/40 bg-[#FBF5EE] px-4 py-3 text-xs text-[#92400E]">
            <span>{globalError}</span>
            <button
              type="button"
              onClick={() => setGlobalError(null)}
              className="shrink-0 font-medium underline"
            >
              닫기
            </button>
          </div>
        )}

        {activeTab === 'collect' && (
          <LinkCollectorSection
            rawUrls={rawUrls}
            onRawUrlsChange={setRawUrls}
            parsedSummary={parsedSummary}
            videos={videos}
            isCollecting={isCollecting}
            activeVideoId={activeVideoId}
            activeStepLabel={activeStepLabel}
            hasGeminiKey={serverStatus.hasGeminiKey}
            hasYoutubeKey={serverStatus.hasYoutubeKey}
            isExpandingPlaylists={isExpandingPlaylists}
            playlistMessage={playlistMessage}
            limitHit={tokenUsage.limitHit}
            onExpandPlaylists={() => void handleExpandPlaylists()}
            onStartCollect={handleStartCollect}
            onPauseCollect={handlePauseCollect}
            onRetryFailed={handleRetryFailed}
          />
        )}

        {activeTab === 'library' && (
          <LibrarySection
            domainSummaries={domainSummaries}
            totalUnitCount={units.length}
            unincludedUnitCount={unincludedUnitCount}
            failedVideos={failedVideos}
            isWriting={isWriting}
            writingScopeLabel={writingScopeLabel}
            limitHit={tokenUsage.limitHit}
            hasGeminiKey={serverStatus.hasGeminiKey}
            onWriteBook={(domain, subtopic) => void handleWriteBook(domain, subtopic)}
            onRenameDomain={handleRenameDomain}
            onMergeDomains={handleMergeDomains}
            onExportBackup={handleExportBackup}
            onImportBackup={(file) => void handleImportBackup(file)}
            backupMessage={backupMessage}
          />
        )}

        {activeTab === 'quota' && (
          <TokenQuotaPanel
            tokenUsage={tokenUsage}
            onUpdateSoftLimit={(limit) => {
              const next: TokenUsageState = {
                ...tokenRef.current,
                softLimitTokens: limit,
                limitHit: limit > 0 ? tokenRef.current.totalTokens >= limit : false,
                limitReason:
                  limit > 0 && tokenRef.current.totalTokens >= limit
                    ? tokenRef.current.limitReason
                    : null,
              };
              tokenRef.current = next;
              setTokenUsage(next);
            }}
            onUpdateBookBudget={(budget) => {
              const next: TokenUsageState = {
                ...tokenRef.current,
                bookTokenBudget: budget,
              };
              tokenRef.current = next;
              setTokenUsage(next);
            }}
            onResumeLimit={() => {
              const next: TokenUsageState = {
                ...tokenRef.current,
                limitHit: false,
                limitReason: null,
              };
              tokenRef.current = next;
              setTokenUsage(next);
            }}
            onResetUsage={() => {
              const next = createInitialTokenState(
                tokenRef.current.softLimitTokens,
                tokenRef.current.bookTokenBudget,
              );
              tokenRef.current = next;
              setTokenUsage(next);
            }}
          />
        )}

        {activeTab === 'export' && (
          <BookExportPanel
            books={books}
            activeBookId={activeBookId}
            onSelectBook={setActiveBookId}
            onDeleteBook={handleDeleteBook}
          />
        )}
      </main>
    </div>
  );
}
