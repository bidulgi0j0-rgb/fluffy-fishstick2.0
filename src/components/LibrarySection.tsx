import { useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  ChevronDown,
  ChevronRight,
  Download,
  ExternalLink,
  GitMerge,
  Loader2,
  Pencil,
  Upload,
} from 'lucide-react';
import type { ContentUnit, DomainSummary, VideoRecord } from '../types';
import { isSafeHttpUrl } from '../utils/youtube';

interface LibrarySectionProps {
  domainSummaries: DomainSummary[];
  totalUnitCount: number;
  unincludedUnitCount: number;
  failedVideos: VideoRecord[];
  isWriting: boolean;
  writingScopeLabel: string | null;
  limitHit: boolean;
  hasGeminiKey: boolean;
  onWriteBook: (domain: string, subtopic?: string) => void;
  onRenameDomain: (oldName: string, newName: string) => void;
  onMergeDomains: (sourceDomain: string, targetDomain: string) => void;
  onExportBackup: () => void;
  onImportBackup: (file: File) => void;
  backupMessage: string | null;
}

export function LibrarySection({
  domainSummaries,
  totalUnitCount,
  unincludedUnitCount,
  failedVideos,
  isWriting,
  writingScopeLabel,
  limitHit,
  hasGeminiKey,
  onWriteBook,
  onRenameDomain,
  onMergeDomains,
  onExportBackup,
  onImportBackup,
  backupMessage,
}: LibrarySectionProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [expandedDomains, setExpandedDomains] = useState<Set<string>>(() => {
    return new Set(domainSummaries.slice(0, 2).map((d) => d.domain));
  });
  const [expandedSubtopics, setExpandedSubtopics] = useState<Set<string>>(new Set());
  const [mergeSource, setMergeSource] = useState<string | null>(null);
  const [mergeTarget, setMergeTarget] = useState<string>('');
  const [editingDomain, setEditingDomain] = useState<string | null>(null);
  const [editingName, setEditingName] = useState<string>('');
  const [showFailed, setShowFailed] = useState(false);

  const commitRename = (oldName: string) => {
    const trimmed = editingName.trim().replace(/\s+/g, ' ');
    if (!trimmed || trimmed === oldName) {
      setEditingDomain(null);
      setEditingName('');
      return;
    }
    if (expandedDomains.has(oldName)) {
      setExpandedDomains((prev) => {
        const next = new Set(prev);
        next.delete(oldName);
        next.add(trimmed);
        return next;
      });
    }
    onRenameDomain(oldName, trimmed);
    setEditingDomain(null);
    setEditingName('');
  };

  const toggleDomain = (domain: string) => {
    setExpandedDomains((prev) => {
      const next = new Set(prev);
      if (next.has(domain)) next.delete(domain);
      else next.add(domain);
      return next;
    });
  };

  const toggleSubtopic = (key: string) => {
    setExpandedSubtopics((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const renderUnitRow = (unit: ContentUnit) => (
    <div
      key={unit.id}
      className="border-t border-[#EFECE6] bg-[#FBF9F5] px-4 py-3 text-xs"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
            <span className="font-medium text-[#1C1917]">{unit.subtopic}</span>
            <span className="font-mono text-[#78716C]">{unit.timeRange}</span>
            <span
              className={`font-medium ${
                unit.included ? 'text-[#78716C]' : 'text-[#1E3A5F]'
              }`}
            >
              {unit.included ? '수록됨' : '미수록'}
            </span>
          </div>
          <p className="font-mono text-[11px] leading-relaxed text-[#44403C]">
            {unit.compressedNote}
          </p>
          {unit.conditions.length > 0 && (
            <p className="text-[11px] text-[#57534E]">
              조건·예외: {unit.conditions.join(' / ')}
            </p>
          )}
        </div>
        {isSafeHttpUrl(unit.sourceUrl) && (
          <a
            href={unit.sourceUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex shrink-0 items-center gap-1 text-[11px] text-[#1E3A5F] hover:underline"
          >
            {unit.sourceTitle.slice(0, 22)}
            <ExternalLink className="h-3 w-3" />
          </a>
        )}
      </div>
    </div>
  );

  return (
    <section aria-label="분류 서재" className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4 border border-[#E5E0D5] bg-white px-5 py-4">
        <div>
          <h2 className="font-serif text-xl font-semibold text-[#1C1917]">분류 서재</h2>
          <p className="mt-1 text-sm text-[#57534E]">
            분야 내 소주제별로 1권씩 집필합니다. 영상이 적은 <strong className="font-medium text-[#1C1917]">음악</strong> 분야만 예외적으로 분야 전체를 1권으로 묶습니다.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="font-mono text-xs tabular-nums text-[#57534E]">
            분야 {domainSummaries.length} · 단위 {totalUnitCount} · 미수록 {unincludedUnitCount}
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onExportBackup}
              className="inline-flex items-center gap-1.5 border border-[#D6D0C4] bg-white px-3 py-1.5 text-xs font-medium text-[#1C1917] transition-colors hover:bg-[#F4F1EB]"
            >
              <Download className="h-3.5 w-3.5" />
              백업 내보내기
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 border border-[#D6D0C4] bg-white px-3 py-1.5 text-xs font-medium text-[#1C1917] transition-colors hover:bg-[#F4F1EB]"
            >
              <Upload className="h-3.5 w-3.5" />
              가져오기
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept="application/json,.json"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) onImportBackup(file);
                e.target.value = '';
              }}
            />
          </div>
        </div>
      </div>

      {backupMessage && (
        <p className="border border-[#E5E0D5] bg-[#EEF3F8] px-4 py-2 text-xs text-[#1E3A5F]">
          {backupMessage}
        </p>
      )}

      {isWriting && writingScopeLabel && (
        <div className="flex items-center gap-2.5 border border-[#1E3A5F]/30 bg-[#EEF3F8] px-4 py-3 text-sm text-[#1E3A5F]">
          <Loader2 className="h-4 w-4 animate-spin shrink-0" />
          <span>
            <strong>{writingScopeLabel}</strong> 원고를 개념 → 원인 → 방법 → 실천 흐름으로 집필하는 중입니다…
          </span>
        </div>
      )}

      {domainSummaries.length === 0 ? (
        <div className="border border-dashed border-[#D6D0C4] bg-white px-6 py-14 text-center">
          <p className="font-serif text-lg text-[#1C1917]">아직 서재에 쌓인 내용 단위가 없습니다.</p>
          <p className="mt-1.5 text-sm text-[#78716C]">
            상단 <strong>링크 입력</strong> 탭에서 수집을 시작하거나 백업 JSON을 불러오세요.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {domainSummaries.map((summary) => {
            const isExpanded = expandedDomains.has(summary.domain);
            const otherDomains = domainSummaries
              .map((d) => d.domain)
              .filter((d) => d !== summary.domain);
            const isMergingThis = mergeSource === summary.domain;
            const isRenamingThis = editingDomain === summary.domain;
            const trimmedDraft = editingName.trim().replace(/\s+/g, ' ');
            const willMergeOnRename =
              isRenamingThis &&
              trimmedDraft.length > 0 &&
              trimmedDraft !== summary.domain &&
              otherDomains.includes(trimmedDraft);

            return (
              <article
                key={summary.domain}
                className="border border-[#E5E0D5] bg-white"
              >
                <div className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
                  <button
                    type="button"
                    onClick={() => toggleDomain(summary.domain)}
                    className="flex min-w-0 flex-1 items-start gap-2.5 text-left"
                  >
                    {isExpanded ? (
                      <ChevronDown className="mt-1 h-4 w-4 shrink-0 text-[#57534E]" />
                    ) : (
                      <ChevronRight className="mt-1 h-4 w-4 shrink-0 text-[#57534E]" />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
                        <h3 className="font-serif text-lg font-semibold text-[#1C1917]">
                          {summary.domain}
                        </h3>
                        {summary.isWholeDomainException && (
                          <span className="text-xs font-medium text-[#1E3A5F]">
                            분야 전체 1권 예외
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 font-mono text-xs tabular-nums text-[#57534E]">
                        단위 {summary.totalUnits} · 미수록 {summary.unincludedUnits} · 소주제 {summary.subtopics.length} · 영상 {summary.videoCount}편
                        {summary.bookCount > 0 ? ` · 편찬 ${summary.bookCount}권` : ''}
                      </p>
                    </div>
                  </button>

                  <div className="flex flex-wrap items-center gap-2 pl-6 sm:pl-0">
                    <button
                      type="button"
                      onClick={() => {
                        if (isRenamingThis) {
                          setEditingDomain(null);
                          setEditingName('');
                        } else {
                          setMergeSource(null);
                          setMergeTarget('');
                          setEditingDomain(summary.domain);
                          setEditingName(summary.domain);
                        }
                      }}
                      className="inline-flex items-center gap-1 border border-[#D6D0C4] bg-white px-2.5 py-1.5 text-xs text-[#57534E] hover:bg-[#F4F1EB]"
                      title="분야명 수정"
                      aria-label={`${summary.domain} 분야명 수정`}
                    >
                      <Pencil className="h-3.5 w-3.5" />
                      이름 수정
                    </button>

                    {otherDomains.length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setEditingDomain(null);
                          setEditingName('');
                          if (isMergingThis) {
                            setMergeSource(null);
                            setMergeTarget('');
                          } else {
                            setMergeSource(summary.domain);
                            setMergeTarget(otherDomains[0]);
                          }
                        }}
                        className="inline-flex items-center gap-1 border border-[#D6D0C4] bg-white px-2.5 py-1.5 text-xs text-[#57534E] hover:bg-[#F4F1EB]"
                        title="유사 분야 병합"
                      >
                        <GitMerge className="h-3.5 w-3.5" />
                        병합
                      </button>
                    )}

                    {summary.isWholeDomainException ? (
                      <button
                        type="button"
                        onClick={() => onWriteBook(summary.domain)}
                        disabled={
                          isWriting ||
                          summary.unincludedUnits === 0 ||
                          !hasGeminiKey ||
                          limitHit
                        }
                        className="inline-flex items-center gap-1.5 bg-[#1E3A5F] px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-[#162C49] disabled:cursor-not-allowed disabled:opacity-45"
                      >
                        <BookOpen className="h-3.5 w-3.5" />
                        {summary.bookCount > 0 ? '다음 권 만들기' : '책 만들기'}
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onWriteBook(summary.domain)}
                        disabled={
                          isWriting ||
                          summary.unincludedUnits === 0 ||
                          !hasGeminiKey ||
                          limitHit
                        }
                        className="inline-flex items-center gap-1.5 border border-[#1E3A5F] bg-white px-3 py-1.5 text-xs font-medium text-[#1E3A5F] transition-colors hover:bg-[#EEF3F8] disabled:cursor-not-allowed disabled:opacity-45"
                      >
                        <BookOpen className="h-3.5 w-3.5" />
                        분야 전체 1권
                      </button>
                    )}
                  </div>
                </div>

                {isRenamingThis && (
                  <div className="flex flex-col gap-2 border-t border-[#EFECE6] bg-[#FBF9F5] px-5 py-2.5 text-xs sm:flex-row sm:flex-wrap sm:items-center">
                    <div className="flex items-center gap-2">
                      <label htmlFor={`rename-domain-${summary.domain}`} className="shrink-0 text-[#57534E]">
                        새 분야명:
                      </label>
                      <input
                        id={`rename-domain-${summary.domain}`}
                        type="text"
                        maxLength={40}
                        autoFocus
                        value={editingName}
                        onChange={(e) => setEditingName(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            commitRename(summary.domain);
                          } else if (e.key === 'Escape') {
                            setEditingDomain(null);
                            setEditingName('');
                          }
                        }}
                        className="min-w-0 flex-1 border border-[#D6D0C4] bg-white px-2.5 py-1.5 text-xs text-[#1C1917] focus:border-[#1E3A5F] focus:outline-none sm:w-56 sm:flex-none sm:py-1"
                      />
                    </div>
                    <div className="flex items-center gap-2 pl-[62px] sm:pl-0">
                      <button
                        type="button"
                        onClick={() => commitRename(summary.domain)}
                        disabled={!trimmedDraft}
                        className="bg-[#1E3A5F] px-3 py-1 font-medium text-white hover:bg-[#162C49] disabled:opacity-50"
                      >
                        저장
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingDomain(null);
                          setEditingName('');
                        }}
                        className="px-2 py-1 text-[#78716C] hover:text-[#1C1917]"
                      >
                        취소
                      </button>
                    </div>
                    {willMergeOnRename && (
                      <span className="w-full text-[11px] text-[#1E3A5F]">
                        기존 '{trimmedDraft}' 분야와 이름이 같아 저장 시 하나로 병합됩니다.
                      </span>
                    )}
                  </div>
                )}

                {isMergingThis && (
                  <div className="flex flex-wrap items-center gap-2 border-t border-[#EFECE6] bg-[#FBF9F5] px-5 py-2.5 text-xs">
                    <span className="text-[#57534E]">
                      <strong>{summary.domain}</strong>의 단위를 합칠 대상 분야:
                    </span>
                    <select
                      value={mergeTarget}
                      onChange={(e) => setMergeTarget(e.target.value)}
                      className="border border-[#D6D0C4] bg-white px-2 py-1 text-xs text-[#1C1917]"
                    >
                      {otherDomains.map((d) => (
                        <option key={d} value={d}>
                          {d}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => {
                        if (mergeTarget) {
                          onMergeDomains(summary.domain, mergeTarget);
                          setMergeSource(null);
                          setMergeTarget('');
                        }
                      }}
                      className="bg-[#1E3A5F] px-3 py-1 font-medium text-white hover:bg-[#162C49]"
                    >
                      합치기
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMergeSource(null);
                        setMergeTarget('');
                      }}
                      className="px-2 py-1 text-[#78716C] hover:text-[#1C1917]"
                    >
                      취소
                    </button>
                  </div>
                )}

                {isExpanded && (
                  <div className="divide-y divide-[#EFECE6] border-t border-[#E5E0D5]">
                    {summary.subtopics.map((bucket) => {
                      const stKey = `${summary.domain}::${bucket.subtopic}`;
                      const stExpanded = expandedSubtopics.has(stKey);
                      return (
                        <div key={stKey}>
                          <div className="flex flex-col gap-2.5 bg-[#FCFBFA] px-5 py-3 pl-8 sm:flex-row sm:items-center sm:justify-between sm:pl-9">
                            <button
                              type="button"
                              onClick={() => toggleSubtopic(stKey)}
                              className="flex min-w-0 flex-1 items-start gap-2 text-left sm:items-center"
                            >
                              {stExpanded ? (
                                <ChevronDown className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#78716C] sm:mt-0" />
                              ) : (
                                <ChevronRight className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#78716C] sm:mt-0" />
                              )}
                              <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
                                <span className="text-sm font-medium text-[#1C1917]">
                                  {bucket.subtopic}
                                </span>
                                <span className="shrink-0 font-mono text-xs tabular-nums text-[#78716C]">
                                  단위 {bucket.totalUnits} · 미수록 {bucket.unincludedUnits}
                                </span>
                              </div>
                            </button>

                            {!summary.isWholeDomainException && (
                              <button
                                type="button"
                                onClick={() => onWriteBook(summary.domain, bucket.subtopic)}
                                disabled={
                                  isWriting ||
                                  bucket.unincludedUnits === 0 ||
                                  !hasGeminiKey ||
                                  limitHit
                                }
                                className="inline-flex shrink-0 items-center justify-center gap-1.5 self-start bg-[#1E3A5F] px-3.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-[#162C49] disabled:cursor-not-allowed disabled:opacity-45 sm:self-auto ml-5 sm:ml-0"
                              >
                                <BookOpen className="h-3.5 w-3.5" />
                                책 만들기
                              </button>
                            )}
                          </div>

                          {stExpanded && <div>{bucket.units.map(renderUnitRow)}</div>}
                        </div>
                      );
                    })}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}

      {failedVideos.length > 0 && (
        <div className="border border-[#E5E0D5] bg-white">
          <button
            type="button"
            onClick={() => setShowFailed((prev) => !prev)}
            className="flex w-full items-center justify-between px-5 py-3 text-left text-xs font-medium text-[#92400E]"
          >
            <span className="inline-flex items-center gap-2">
              <AlertTriangle className="h-4 w-4" />
              접근 실패 영상 {failedVideos.length}편 (내용을 지어내지 않고 실패로 기록됨)
            </span>
            {showFailed ? (
              <ChevronDown className="h-4 w-4" />
            ) : (
              <ChevronRight className="h-4 w-4" />
            )}
          </button>
          {showFailed && (
            <div className="divide-y divide-[#EFECE6] border-t border-[#E5E0D5]">
              {failedVideos.map((v) => (
                <div key={v.videoId} className="flex items-start justify-between gap-3 px-5 py-2.5 text-xs">
                  <div className="min-w-0">
                    <p className="truncate font-medium text-[#1C1917]">{v.title}</p>
                    <p className="mt-0.5 text-[#B45309]">{v.errorReason || '접근 불가'}</p>
                  </div>
                  <span className="shrink-0 font-mono text-[#78716C]">{v.videoId}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
