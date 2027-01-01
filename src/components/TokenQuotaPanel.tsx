import { useState } from 'react';
import { RotateCcw } from 'lucide-react';
import type { TokenUsageState } from '../types';

interface TokenQuotaPanelProps {
  tokenUsage: TokenUsageState;
  onUpdateSoftLimit: (limit: number) => void;
  onUpdateBookBudget: (budget: number) => void;
  onResumeLimit: () => void;
  onResetUsage: () => void;
}

export function TokenQuotaPanel({
  tokenUsage,
  onUpdateSoftLimit,
  onUpdateBookBudget,
  onResumeLimit,
  onResetUsage,
}: TokenQuotaPanelProps) {
  const [limitInput, setLimitInput] = useState(String(tokenUsage.softLimitTokens));
  const [budgetInput, setBudgetInput] = useState(String(tokenUsage.bookTokenBudget));

  const pct =
    tokenUsage.softLimitTokens > 0
      ? Math.min(100, Math.round((tokenUsage.totalTokens / tokenUsage.softLimitTokens) * 100))
      : 0;

  const applySettings = () => {
    const parsedLimit = Number(limitInput.replace(/[^0-9]/g, ''));
    const parsedBudget = Number(budgetInput.replace(/[^0-9]/g, ''));
    if (Number.isFinite(parsedLimit) && parsedLimit >= 0) {
      onUpdateSoftLimit(parsedLimit);
    }
    if (Number.isFinite(parsedBudget) && parsedBudget >= 10_000) {
      onUpdateBookBudget(parsedBudget);
    }
  };

  return (
    <section aria-label="토큰 한도 현황" className="space-y-5">
      <div className="border border-[#E5E0D5] bg-white p-6">
        <div className="flex flex-wrap items-baseline justify-between gap-3">
          <div>
            <h2 className="font-serif text-xl font-semibold text-[#1C1917]">토큰 한도 현황</h2>
            <p className="mt-1 text-sm text-[#57534E]">
              한도에 도달하면 자동으로 작업을 멈추고 현재 서재 상태를 보존합니다. 한 권당 목표 예산을 넘는 소주제는 미수록으로 남깁니다.
            </p>
          </div>
          <button
            type="button"
            onClick={onResetUsage}
            className="inline-flex items-center gap-1.5 border border-[#D6D0C4] px-3 py-1.5 text-xs text-[#57534E] hover:bg-[#F4F1EB]"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            누적 초기화
          </button>
        </div>

        {/* Metrics Row */}
        <div className="mt-6 grid grid-cols-2 gap-4 border-y border-[#E5E0D5] py-5 sm:grid-cols-4">
          <div>
            <p className="text-xs text-[#78716C]">누적 총 토큰</p>
            <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-[#1C1917]">
              {tokenUsage.totalTokens.toLocaleString('ko-KR')}
            </p>
          </div>
          <div>
            <p className="text-xs text-[#78716C]">입력 / 출력</p>
            <p className="mt-1 font-mono text-lg font-medium tabular-nums text-[#57534E]">
              {tokenUsage.inputTokens.toLocaleString('ko-KR')} /{' '}
              {tokenUsage.outputTokens.toLocaleString('ko-KR')}
            </p>
          </div>
          <div>
            <p className="text-xs text-[#78716C]">사고 토큰</p>
            <p className="mt-1 font-mono text-lg font-medium tabular-nums text-[#57534E]">
              {tokenUsage.thoughtTokens.toLocaleString('ko-KR')}
            </p>
          </div>
          <div>
            <p className="text-xs text-[#78716C]">누적 호출</p>
            <p className="mt-1 font-mono text-lg font-medium tabular-nums text-[#57534E]">
              {tokenUsage.requestCount.toLocaleString('ko-KR')}회
            </p>
          </div>
        </div>

        {/* Progress Bar */}
        <div className="mt-5">
          <div className="flex items-center justify-between text-xs text-[#57534E]">
            <span>자동 정지 한도 대비 사용률</span>
            <span className="font-mono tabular-nums">
              {tokenUsage.softLimitTokens > 0
                ? `${pct}% (${tokenUsage.softLimitTokens.toLocaleString('ko-KR')})`
                : '제한 없음'}
            </span>
          </div>
          <div className="mt-2 h-2 w-full bg-[#EFECE6]">
            <div
              className={`h-full transition-all ${
                tokenUsage.limitHit ? 'bg-[#B45309]' : 'bg-[#1E3A5F]'
              }`}
              style={{ width: `${tokenUsage.softLimitTokens > 0 ? pct : 0}%` }}
            />
          </div>
        </div>

        {tokenUsage.limitHit && (
          <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border border-[#B45309]/40 bg-[#FBF5EE] px-4 py-3">
            <p className="text-xs text-[#92400E]">
              {tokenUsage.limitReason || '토큰 한도에 도달해 일시정지되었습니다.'}
            </p>
            <button
              type="button"
              onClick={onResumeLimit}
              className="bg-[#92400E] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#78350F]"
            >
              이어서 진행 허용
            </button>
          </div>
        )}

        {/* Controls */}
        <div className="mt-6 grid gap-4 sm:grid-cols-2">
          <label className="block">
            <span className="text-xs font-medium text-[#1C1917]">자동 정지 한도 (토큰)</span>
            <input
              type="number"
              min={0}
              step={50000}
              value={limitInput}
              onChange={(e) => setLimitInput(e.target.value)}
              className="mt-1.5 w-full border border-[#D6D0C4] bg-[#FBF9F5] px-3 py-2 font-mono text-sm tabular-nums text-[#1C1917] focus:border-[#1E3A5F] focus:outline-none"
            />
            <span className="mt-1 block text-[11px] text-[#78716C]">
              0으로 설정하면 앱 내부 자동 정지를 끕니다.
            </span>
          </label>

          <label className="block">
            <span className="text-xs font-medium text-[#1C1917]">한 권당 목표 예산 (토큰)</span>
            <input
              type="number"
              min={10000}
              step={10000}
              value={budgetInput}
              onChange={(e) => setBudgetInput(e.target.value)}
              className="mt-1.5 w-full border border-[#D6D0C4] bg-[#FBF9F5] px-3 py-2 font-mono text-sm tabular-nums text-[#1C1917] focus:border-[#1E3A5F] focus:outline-none"
            />
            <span className="mt-1 block text-[11px] text-[#78716C]">
              이 예산을 넘는 소주제는 다음 권을 위해 미수록으로 남습니다.
            </span>
          </label>
        </div>

        <div className="mt-4 flex justify-end">
          <button
            type="button"
            onClick={applySettings}
            className="bg-[#1E3A5F] px-4 py-2 text-xs font-medium text-white hover:bg-[#162C49]"
          >
            한도 설정 저장
          </button>
        </div>
      </div>
    </section>
  );
}
