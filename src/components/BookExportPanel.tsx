import { useState } from 'react';
import { Download, ExternalLink, Loader2, Trash2 } from 'lucide-react';
import type { BookRecord } from '../types';
import { countAddedAnalogies, countDisagreements } from '../utils/bookPlanner';
import { buildDocxFilename, generateBookDocx, triggerBlobDownload } from '../utils/docxExport';
import { isSafeHttpUrl } from '../utils/youtube';

interface BookExportPanelProps {
  books: BookRecord[];
  activeBookId: string | null;
  onSelectBook: (id: string) => void;
  onDeleteBook: (id: string) => void;
}

function renderHighlightedProse(text: string) {
  const parts = text.split(/(\[추가\])/g);
  return parts.map((part, idx) =>
    part === '[추가]' ? (
      <strong key={idx} className="font-semibold text-[#1E3A5F]">
        [추가]
      </strong>
    ) : (
      <span key={idx}>{part}</span>
    ),
  );
}

export function BookExportPanel({
  books,
  activeBookId,
  onSelectBook,
  onDeleteBook,
}: BookExportPanelProps) {
  const [isExporting, setIsExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);

  const activeBook = books.find((b) => b.id === activeBookId) ?? books[0] ?? null;

  const handleDownload = async () => {
    if (!activeBook) return;
    setIsExporting(true);
    setExportError(null);
    try {
      const blob = await generateBookDocx(activeBook);
      const filename = buildDocxFilename(activeBook);
      triggerBlobDownload(blob, filename);
    } catch {
      setExportError('Word 파일 생성 중 오류가 발생했습니다. 다시 시도해 주세요.');
    } finally {
      setIsExporting(false);
    }
  };

  if (books.length === 0) {
    return (
      <section aria-label="Word 내려받기" className="border border-dashed border-[#D6D0C4] bg-white px-6 py-16 text-center">
        <p className="font-serif text-lg text-[#1C1917]">아직 완성된 단행본이 없습니다.</p>
        <p className="mt-2 text-sm text-[#78716C]">
          <strong>분류 서재</strong>에서 분야나 소주제의 <strong>책 만들기</strong> 버튼을 누르면 이곳에 원고가 쌓입니다.
        </p>
      </section>
    );
  }

  const addedCount = activeBook ? countAddedAnalogies(activeBook) : 0;
  const diffCount = activeBook ? countDisagreements(activeBook) : 0;

  return (
    <section aria-label="Word 내려받기" className="grid grid-cols-1 gap-6 lg:grid-cols-[280px_minmax(0,1fr)]">
      {/* Saved Volumes List */}
      <aside className="min-w-0 space-y-2 border border-[#E5E0D5] bg-white p-4">
        <h2 className="px-1 text-xs font-semibold uppercase tracking-wider text-[#78716C]">
          편찬된 단행본 ({books.length})
        </h2>
        <div className="divide-y divide-[#EFECE6]">
          {books.map((book) => {
            const isSelected = activeBook?.id === book.id;
            return (
              <div
                key={book.id}
                className={`group flex items-start justify-between gap-2 px-2 py-3 ${
                  isSelected ? 'bg-[#EEF3F8]' : 'hover:bg-[#FBF9F5]'
                }`}
              >
                <button
                  type="button"
                  onClick={() => onSelectBook(book.id)}
                  className="min-w-0 flex-1 text-left"
                >
                  <p className="text-[11px] font-medium text-[#1E3A5F]">
                    {book.domain} · {book.scopeLabel} · 제{book.volumeNumber}권
                  </p>
                  <p className="mt-0.5 truncate font-serif text-sm font-semibold text-[#1C1917]">
                    {book.title}
                  </p>
                  <p className="mt-0.5 font-mono text-[11px] tabular-nums text-[#78716C]">
                    단위 {book.includedUnitIds.length} · 장 {book.chapters.length}
                    {book.remainingUnincludedCount > 0 ? ` · 미수록 ${book.remainingUnincludedCount}` : ''}
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() => onDeleteBook(book.id)}
                  aria-label={`${book.title} 삭제`}
                  className="shrink-0 p-1 text-[#A8A29E] opacity-70 hover:text-[#B45309] hover:opacity-100"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            );
          })}
        </div>
      </aside>

      {/* Active Book Galley */}
      {activeBook && (
        <article className="min-w-0 border border-[#E5E0D5] bg-white">
          <div className="flex flex-col gap-4 border-b border-[#E5E0D5] px-5 py-5 sm:flex-row sm:items-start sm:justify-between sm:px-6">
            <div className="min-w-0 flex-1">
              <p className="text-xs font-medium text-[#1E3A5F]">
                {activeBook.domain} · {activeBook.scopeLabel} · 제{activeBook.volumeNumber}권
              </p>
              <h3 className="mt-1 font-serif text-xl font-bold text-[#1C1917] sm:text-2xl">
                {activeBook.title}
              </h3>
              <p className="mt-1 text-sm text-[#57534E]">{activeBook.subtitle}</p>
              <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 font-mono text-xs tabular-nums text-[#78716C]">
                <span>단위 {activeBook.includedUnitIds.length}건</span>
                <span>출처 {activeBook.sources.length}편</span>
                <span>본문 {activeBook.chapters.length}장</span>
                <span>[추가] 비유 {addedCount}곳</span>
                <span>관점 차이 {diffCount}건</span>
              </div>
            </div>

            <button
              type="button"
              onClick={handleDownload}
              disabled={isExporting}
              className="inline-flex w-full shrink-0 items-center justify-center gap-2 bg-[#1E3A5F] px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-[#162C49] disabled:opacity-50 sm:w-auto"
            >
              {isExporting ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Download className="h-4 w-4" />
              )}
              Word 내려받기 (.docx)
            </button>
          </div>

          {exportError && (
            <p className="border-b border-[#E5E0D5] bg-[#FBF5EE] px-6 py-2.5 text-xs text-[#92400E]">
              {exportError}
            </p>
          )}

          {activeBook.remainingUnincludedCount > 0 && (
            <p className="border-b border-[#E5E0D5] bg-[#EEF3F8] px-6 py-2.5 text-xs text-[#1E3A5F]">
              한 권당 토큰 예산으로 인해 미수록 단위 <strong>{activeBook.remainingUnincludedCount}건</strong>이 서재에 남아 있습니다. 서재에서 다음 권으로 이어서 만들 수 있습니다.
            </p>
          )}

          <div className="space-y-8 px-6 py-7 sm:px-9">
            {activeBook.hookQuestion && (
              <div className="border-t-2 border-b border-[#1E3A5F] bg-[#EEF3F8]/70 px-5 py-4">
                <p className="text-xs font-semibold text-[#1E3A5F]">이 책이 던지는 질문</p>
                <p className="mt-1 font-serif text-lg italic text-[#1C1917]">
                  “{activeBook.hookQuestion}”
                </p>
              </div>
            )}

            {activeBook.preface && (
              <div>
                <h4 className="font-serif text-base font-semibold text-[#1C1917]">서문</h4>
                <p className="mt-2 whitespace-pre-line text-sm leading-7 text-[#292524]">
                  {renderHighlightedProse(activeBook.preface)}
                </p>
              </div>
            )}

            {/* Chapters */}
            <div className="space-y-10 border-t border-[#E5E0D5] pt-7">
              {activeBook.chapters.map((ch) => (
                <section key={ch.index} className="space-y-3.5">
                  <div>
                    <p className="text-xs font-semibold text-[#1E3A5F]">
                      제{ch.index}장 · {ch.stage}
                    </p>
                    <h4 className="mt-0.5 border-b border-[#E5E0D5] pb-2 font-serif text-xl font-semibold text-[#1C1917]">
                      {ch.chapterTitle || ch.subtopic}
                    </h4>
                  </div>

                  {ch.keyInsight && (
                    <div className="bg-[#F4F1EB] px-4 py-3 text-sm font-medium text-[#1C1917]">
                      핵심 통찰: {ch.keyInsight}
                    </div>
                  )}

                  <div className="space-y-3 text-sm leading-7 text-[#1C1917]">
                    {ch.paragraphs.map((p, idx) => (
                      <p key={idx} className="indent-4">
                        {renderHighlightedProse(p)}
                      </p>
                    ))}
                  </div>

                  {ch.conditionsNote && (
                    <div className="border border-[#1E3A5F]/30 bg-[#F4F1EB] px-4 py-3 text-xs leading-6 text-[#1C1917]">
                      <strong className="text-[#1E3A5F]">적용 조건 및 예외:</strong>{' '}
                      {ch.conditionsNote}
                    </div>
                  )}

                  {ch.disagreements.length > 0 && (
                    <div className="border border-[#B45309]/40 bg-[#FBF5EE] px-4 py-3 text-xs leading-6">
                      <p className="font-semibold text-[#92400E]">영상 간 관점 차이 (분리 기록)</p>
                      {ch.disagreements.map((d, dIdx) => (
                        <div key={dIdx} className="mt-2">
                          <p className="font-medium text-[#1C1917]">쟁점: {d.issue}</p>
                          <ul className="mt-1 space-y-1 pl-3 text-[#44403C]">
                            {d.positions.map((pos, pIdx) => (
                              <li key={pIdx}>
                                <strong>{pos.sourceLabel}</strong> ({pos.timeRange}): {pos.stance}
                              </li>
                            ))}
                          </ul>
                        </div>
                      ))}
                    </div>
                  )}

                  {(ch.diagram || ch.comparisonTable) && (
                    <p className="text-xs text-[#57534E]">
                      Word 문서 포함 요소:
                      {ch.diagram ? ` 도해(${ch.diagram.type})` : ''}
                      {ch.diagram && ch.comparisonTable ? ' · ' : ''}
                      {ch.comparisonTable ? ` 비교표(${ch.comparisonTable.rows.length}행)` : ''}
                    </p>
                  )}
                </section>
              ))}
            </div>

            {activeBook.actionItems.length > 0 && (
              <div className="border-t border-[#E5E0D5] pt-6">
                <h4 className="font-serif text-lg font-semibold text-[#1C1917]">실천 과제</h4>
                <div className="mt-3 overflow-x-auto">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="bg-[#1E3A5F] text-white">
                        <th className="px-3 py-2 font-medium">단계</th>
                        <th className="px-3 py-2 font-medium">과제</th>
                        <th className="px-3 py-2 font-medium">적용 조건</th>
                        <th className="px-3 py-2 font-medium">실행 방법</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E5E0D5]">
                      {activeBook.actionItems.map((item, idx) => (
                        <tr key={idx} className={idx % 2 === 1 ? 'bg-[#F4F1EB]/60' : ''}>
                          <td className="px-3 py-2.5 font-medium text-[#1E3A5F]">{item.stage}</td>
                          <td className="px-3 py-2.5 font-medium text-[#1C1917]">{item.title}</td>
                          <td className="px-3 py-2.5 text-[#57534E]">{item.condition}</td>
                          <td className="px-3 py-2.5 text-[#1C1917]">{item.practice}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            <div className="border-t border-[#E5E0D5] pt-6">
              <h4 className="font-serif text-lg font-semibold text-[#1C1917]">출처 및 시간대</h4>
              <ul className="mt-3 space-y-2 text-xs">
                {activeBook.sources.map((src, idx) => (
                  <li key={src.videoId} className="flex flex-wrap items-baseline justify-between gap-2">
                    <div className="min-w-0">
                      <span className="font-medium text-[#1C1917]">
                        {idx + 1}. {src.title}
                      </span>{' '}
                      <span className="font-mono text-[#78716C]">
                        ({src.timeRanges.length > 0 ? src.timeRanges.join(', ') : '전체'})
                      </span>
                    </div>
                    {isSafeHttpUrl(src.url) && (
                      <a
                        href={src.url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex shrink-0 items-center gap-1 text-[#1E3A5F] hover:underline"
                      >
                        영상 열기
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </article>
      )}
    </section>
  );
}
