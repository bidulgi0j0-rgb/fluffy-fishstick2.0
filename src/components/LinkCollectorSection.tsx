import { useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ExternalLink,
  ListVideo,
  Loader2,
  Pause,
  Play,
  RotateCcw,
} from 'lucide-react';
import type { ParseUrlsSummary, QueueItem, VideoRecord } from '../types';
import { buildThumbnailUrl, isSafeHttpUrl } from '../utils/youtube';

interface LinkCollectorSectionProps {
  rawUrls: string;
  onRawUrlsChange: (value: string) => void;
  parsedSummary: ParseUrlsSummary;
  videos: Record<string, VideoRecord>;
  isCollecting: boolean;
  activeVideoId: string | null;
  activeStepLabel: string | null;
  hasGeminiKey: boolean;
  hasYoutubeKey: boolean;
  isExpandingPlaylists: boolean;
  playlistMessage: string | null;
  limitHit: boolean;
  onExpandPlaylists: () => void;
  onStartCollect: () => void;
  onPauseCollect: () => void;
  onRetryFailed: () => void;
}

type QueueFilter = 'all' | 'pending' | 'completed' | 'failed';

export function LinkCollectorSection({
  rawUrls,
  onRawUrlsChange,
  parsedSummary,
  videos,
  isCollecting,
  activeVideoId,
  activeStepLabel,
  hasGeminiKey,
  hasYoutubeKey,
  isExpandingPlaylists,
  playlistMessage,
  limitHit,
  onExpandPlaylists,
  onStartCollect,
  onPauseCollect,
  onRetryFailed,
}: LinkCollectorSectionProps) {
  const [filter, setFilter] = useState<QueueFilter>('all');

  const counts = useMemo(() => {
    let pending = 0;
    let completed = 0;
    let failed = 0;
    for (const item of parsedSummary.uniqueVideos) {
      if (item.videoId === activeVideoId) {
        pending += 1;
        continue;
      }
      const saved = videos[item.videoId];
      if (saved?.status === 'completed') completed += 1;
      else if (saved?.status === 'failed') failed += 1;
      else pending += 1;
    }
    return {
      all: parsedSummary.uniqueVideos.length,
      pending,
      completed,
      failed,
    };
  }, [parsedSummary.uniqueVideos, videos, activeVideoId]);

  const filteredItems = useMemo(() => {
    return parsedSummary.uniqueVideos.filter((item) => {
      const saved = videos[item.videoId];
      const status =
        item.videoId === activeVideoId
          ? 'analyzing'
          : saved?.status === 'completed'
            ? 'completed'
            : saved?.status === 'failed'
              ? 'failed'
              : 'pending';
      if (filter === 'all') return true;
      if (filter === 'pending') return status === 'pending' || status === 'analyzing';
      return status === filter;
    });
  }, [parsedSummary.uniqueVideos, videos, activeVideoId, filter]);

  const renderStatusLabel = (item: QueueItem) => {
    if (item.videoId === activeVideoId) {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#1E3A5F]">
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          {activeStepLabel || '분석 중'}
        </span>
      );
    }
    const saved = videos[item.videoId];
    if (saved?.status === 'completed') {
      return (
        <span className="inline-flex items-center gap-1 text-xs font-medium text-[#1E3A5F]">
          <CheckCircle2 className="h-3.5 w-3.5" />
          완료
        </span>
      );
    }
    if (saved?.status === 'failed') {
      return (
        <span className="inline-flex items-center gap-1 text-xs font-medium text-[#B45309]">
          <AlertCircle className="h-3.5 w-3.5" />
          실패
        </span>
      );
    }
    return <span className="text-xs text-[#78716C]">대기</span>;
  };

  return (
    <section aria-label="영상 링크 수집" className="space-y-6">
      <div className="border border-[#E5E0D5] bg-white p-5 sm:p-6">
        <div className="flex flex-wrap items-baseline justify-between gap-3">
          <div>
            <h2 className="font-serif text-xl font-semibold text-[#1C1917]">영상 링크 입력</h2>
            <p className="mt-1 text-sm text-[#57534E]">
              수집 단계에서는 Word를 만들지 않고, 제목·썸네일 1차 분류 후 영상을 내용 단위로 쪼개 서재에 누적합니다.
            </p>
          </div>
          <div className="font-mono text-xs tabular-nums text-[#57534E]">
            고유 {counts.all}편 · 완료 {counts.completed} · 대기 {counts.pending} · 실패 {counts.failed}
          </div>
        </div>

        <label htmlFor="youtube-urls-input" className="sr-only">
          유튜브 링크 목록 (한 줄에 하나)
        </label>
        <textarea
          id="youtube-urls-input"
          value={rawUrls}
          onChange={(e) => onRawUrlsChange(e.target.value)}
          rows={7}
          spellCheck={false}
          placeholder="https://www.youtube.com/watch?v=... 형식으로 한 줄에 하나씩 입력하세요."
          className="mt-4 w-full border border-[#D6D0C4] bg-[#FBF9F5] p-3.5 font-mono text-xs leading-relaxed text-[#1C1917] placeholder:text-[#A8A29E] focus:border-[#1E3A5F] focus:outline-none"
        />

        <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[#78716C]">
            <span>중복 제외 {parsedSummary.duplicateVideoIds.length}건</span>
            {parsedSummary.invalidLines.length > 0 && (
              <span className="text-[#B45309]">형식 오류 {parsedSummary.invalidLines.length}줄</span>
            )}
            {parsedSummary.playlistIds.length > 0 && (
              <span>재생목록 {parsedSummary.playlistIds.length}개 감지</span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {parsedSummary.playlistIds.length > 0 && (
              <button
                type="button"
                onClick={onExpandPlaylists}
                disabled={isExpandingPlaylists || isCollecting}
                className="inline-flex items-center gap-1.5 border border-[#D6D0C4] bg-white px-3 py-2 text-xs font-medium text-[#1C1917] transition-colors hover:bg-[#F4F1EB] disabled:opacity-50"
              >
                {isExpandingPlaylists ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <ListVideo className="h-3.5 w-3.5" />
                )}
                재생목록 펼치기
              </button>
            )}

            {counts.failed > 0 && !isCollecting && (
              <button
                type="button"
                onClick={onRetryFailed}
                disabled={!hasGeminiKey}
                className="inline-flex items-center gap-1.5 border border-[#D6D0C4] bg-white px-3 py-2 text-xs font-medium text-[#57534E] transition-colors hover:bg-[#F4F1EB] disabled:opacity-50"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                실패 재시도 ({counts.failed})
              </button>
            )}

            {isCollecting ? (
              <button
                type="button"
                onClick={onPauseCollect}
                className="inline-flex items-center gap-1.5 bg-[#57534E] px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-[#44403C]"
              >
                <Pause className="h-4 w-4" />
                일시정지
              </button>
            ) : (
              <button
                type="button"
                onClick={onStartCollect}
                disabled={counts.pending === 0 || !hasGeminiKey || limitHit}
                className="inline-flex items-center gap-1.5 bg-[#1E3A5F] px-5 py-2 text-sm font-medium text-white transition-colors hover:bg-[#162C49] disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Play className="h-4 w-4" />
                수집 ({counts.pending})
              </button>
            )}
          </div>
        </div>

        {!hasGeminiKey && (
          <p className="mt-3 border border-[#E5E0D5] bg-[#FBF5EE] px-3.5 py-2.5 text-xs text-[#92400E]">
            서버에 Gemini API 키가 설정되어 있지 않습니다. Settings &gt; Secrets에 GEMINI_API_KEY를 등록하면 영상 분석을 시작할 수 있습니다.
          </p>
        )}

        {parsedSummary.playlistIds.length > 0 && !hasYoutubeKey && (
          <p className="mt-2 text-xs text-[#78716C]">
            재생목록 링크의 전체 항목 펼치기는 서버에 YouTube Data API 키가 있을 때만 동작합니다. 개별 영상 링크는 바로 수집됩니다.
          </p>
        )}

        {playlistMessage && (
          <p className="mt-2 text-xs text-[#1E3A5F]">{playlistMessage}</p>
        )}
      </div>

      {/* Queue List */}
      <div className="border border-[#E5E0D5] bg-white">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E5E0D5] px-5 py-3">
          <h3 className="text-sm font-semibold text-[#1C1917]">수집 대기열</h3>
          <div className="flex items-center gap-4 text-xs">
            {(
              [
                ['all', '전체', counts.all],
                ['pending', '대기', counts.pending],
                ['completed', '완료', counts.completed],
                ['failed', '실패', counts.failed],
              ] as Array<[QueueFilter, string, number]>
            ).map(([key, label, count]) => (
              <button
                key={key}
                type="button"
                onClick={() => setFilter(key)}
                className={`border-b-2 pb-1 transition-colors tabular-nums ${
                  filter === key
                    ? 'border-[#1E3A5F] font-semibold text-[#1E3A5F]'
                    : 'border-transparent text-[#78716C] hover:text-[#1C1917]'
                }`}
              >
                {label} {count}
              </button>
            ))}
          </div>
        </div>

        <div className="max-h-[460px] divide-y divide-[#EFECE6] overflow-y-auto">
          {filteredItems.length === 0 ? (
            <div className="px-5 py-10 text-center text-sm text-[#78716C]">
              해당 상태의 영상이 없습니다.
            </div>
          ) : (
            filteredItems.map((item) => {
              const saved = videos[item.videoId];
              const thumbUrl = saved?.thumbnailUrl || buildThumbnailUrl(item.videoId);
              const isCurrent = item.videoId === activeVideoId;

              return (
                <div
                  key={item.videoId}
                  className={`flex items-start gap-3.5 px-5 py-3 ${
                    isCurrent ? 'bg-[#EEF3F8]/60' : 'hover:bg-[#FBF9F5]'
                  }`}
                >
                  <img
                    src={thumbUrl}
                    alt=""
                    loading="lazy"
                    className="h-12 w-20 shrink-0 border border-[#E5E0D5] bg-[#F4F1EB] object-cover"
                    onError={(e) => {
                      (e.currentTarget as HTMLImageElement).style.visibility = 'hidden';
                    }}
                  />

                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span
                        className={`truncate text-sm font-medium ${
                          saved?.title ? 'text-[#1C1917]' : 'text-[#57534E]'
                        }`}
                      >
                        {saved?.title || '제목 조회 대기'}
                      </span>
                      {item.isShort && (
                        <span className="text-[11px] font-medium text-[#78716C]">Shorts</span>
                      )}
                    </div>

                    <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-[#78716C]">
                      <span className="font-mono">{item.videoId}</span>
                      {saved?.preDomain && (
                        <span className="text-[#57534E]">1차 분야: {saved.preDomain}</span>
                      )}
                      {saved?.status === 'completed' && (
                        <span className="tabular-nums text-[#1E3A5F]">
                          내용 단위 {saved.unitCount}건
                        </span>
                      )}
                      {saved?.status === 'failed' && saved.errorReason && (
                        <span className="text-[#B45309]">{saved.errorReason}</span>
                      )}
                    </div>
                  </div>

                  <div className="flex shrink-0 flex-col items-end gap-1.5">
                    {renderStatusLabel(item)}
                    {isSafeHttpUrl(item.url) && (
                      <a
                        href={item.url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-[11px] text-[#78716C] hover:text-[#1E3A5F]"
                      >
                        원본
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </section>
  );
}
