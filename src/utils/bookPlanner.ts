import type {
  ActionItem,
  BookChapter,
  BookRecord,
  BookSource,
  ContentUnit,
  LogicalStage,
  TokenUsage,
} from '../types';
import { createEmptyUsage, normalizeLabel, sumUsage } from './library';

export const STAGE_ORDER: Record<LogicalStage, number> = {
  개념: 0,
  원인: 1,
  방법: 2,
  실천: 3,
};

export interface PlannedSubtopicGroup {
  subtopic: string;
  stage: LogicalStage;
  units: ContentUnit[];
  estimatedTokens: number;
}

export interface BookVolumePlan {
  includedGroups: PlannedSubtopicGroup[];
  includedUnitIds: string[];
  deferredUnits: ContentUnit[];
  estimatedTokens: number;
}

export function estimateUnitTokens(unit: ContentUnit): number {
  const payloadLen =
    unit.subtopic.length +
    unit.compressedNote.length +
    unit.conditions.join(' ').length +
    unit.sourceTitle.length +
    unit.timeRange.length +
    48;
  // Rough Korean + JSON + output expansion multiplier for faithful prose writing
  return Math.max(350, Math.ceil(payloadLen * 2.8));
}

export function inferStageHeuristic(subtopic: string, sampleText: string): LogicalStage {
  const combined = `${subtopic} ${sampleText}`;
  if (/(실천|루틴|습관화|훈련|적용|체크|과제|매일|실험|단계별)/.test(combined)) {
    return '실천';
  }
  if (/(방법|전략|기법|설계|원칙|규칙|팁|노하우|대처|전환|연습)/.test(combined)) {
    return '방법';
  }
  if (/(원인|이유|심리|뇌|메커니즘|구조|패턴|오류|편향|장벽|문제|왜)/.test(combined)) {
    return '원인';
  }
  return '개념';
}

export function groupUnitsForWriting(units: ContentUnit[]): PlannedSubtopicGroup[] {
  const unincluded = units.filter((u) => !u.included);
  const map = new Map<string, ContentUnit[]>();

  for (const unit of unincluded) {
    const key = normalizeLabel(unit.subtopic, '핵심 원리');
    const list = map.get(key) ?? [];
    list.push(unit);
    map.set(key, list);
  }

  const groups: PlannedSubtopicGroup[] = [];
  for (const [subtopic, groupUnits] of map.entries()) {
    const sample = groupUnits.map((u) => u.compressedNote).join(' ');
    const stage = inferStageHeuristic(subtopic, sample);
    const estimatedTokens = groupUnits.reduce((sum, u) => sum + estimateUnitTokens(u), 0) + 1800;
    groups.push({ subtopic, stage, units: groupUnits, estimatedTokens });
  }

  return sortGroupsByLogicalStage(groups);
}

export function sortGroupsByLogicalStage(
  groups: PlannedSubtopicGroup[],
): PlannedSubtopicGroup[] {
  return [...groups].sort(
    (a, b) =>
      STAGE_ORDER[a.stage] - STAGE_ORDER[b.stage] ||
      b.units.length - a.units.length ||
      a.subtopic.localeCompare(b.subtopic, 'ko'),
  );
}

/**
 * Packs complete subtopic groups into one volume strictly within token budget.
 * Never truncates a subtopic halfway: excess subtopics remain unincluded for the next volume.
 * If the very first subtopic alone exceeds the budget, packs individual whole units until budget fills.
 */
export function packVolumeByTokenBudget(
  orderedGroups: PlannedSubtopicGroup[],
  bookTokenBudget: number,
): BookVolumePlan {
  const safeBudget = Math.max(4000, bookTokenBudget);
  const includedGroups: PlannedSubtopicGroup[] = [];
  const deferredUnits: ContentUnit[] = [];
  let usedTokens = 0;

  for (let i = 0; i < orderedGroups.length; i++) {
    const group = orderedGroups[i];
    if (includedGroups.length === 0 && group.estimatedTokens > safeBudget) {
      // Single huge subtopic: pack whole atomic units inside it without exceeding budget
      const fitUnits: ContentUnit[] = [];
      let localTokens = 1800;
      for (const unit of group.units) {
        const ut = estimateUnitTokens(unit);
        if (fitUnits.length > 0 && localTokens + ut > safeBudget) {
          deferredUnits.push(unit);
        } else {
          fitUnits.push(unit);
          localTokens += ut;
        }
      }
      if (fitUnits.length > 0) {
        includedGroups.push({
          ...group,
          units: fitUnits,
          estimatedTokens: localTokens,
        });
        usedTokens += localTokens;
      }
      continue;
    }

    if (usedTokens + group.estimatedTokens <= safeBudget) {
      includedGroups.push(group);
      usedTokens += group.estimatedTokens;
    } else {
      deferredUnits.push(...group.units);
    }
  }

  const includedUnitIds = includedGroups.flatMap((g) => g.units.map((u) => u.id));
  return {
    includedGroups,
    includedUnitIds,
    deferredUnits,
    estimatedTokens: usedTokens,
  };
}

export function batchSubtopicGroupsForApi(
  groups: PlannedSubtopicGroup[],
  maxUnitsPerCall = 14,
  maxGroupsPerCall = 2,
): PlannedSubtopicGroup[][] {
  if (groups.length === 0) return [];
  const batches: PlannedSubtopicGroup[][] = [];
  let current: PlannedSubtopicGroup[] = [];
  let currentUnits = 0;

  for (const g of groups) {
    const wouldExceedUnits = current.length > 0 && currentUnits + g.units.length > maxUnitsPerCall;
    const wouldExceedGroups = current.length >= maxGroupsPerCall;
    if (wouldExceedUnits || wouldExceedGroups) {
      batches.push(current);
      current = [];
      currentUnits = 0;
    }
    current.push(g);
    currentUnits += g.units.length;
  }

  if (current.length > 0) batches.push(current);
  return batches;
}

export function buildBookSources(units: ContentUnit[]): BookSource[] {
  const map = new Map<string, { url: string; title: string; ranges: Set<string> }>();
  for (const u of units) {
    const existing = map.get(u.videoId) ?? {
      url: u.sourceUrl,
      title: u.sourceTitle || u.videoId,
      ranges: new Set<string>(),
    };
    if (u.timeRange.trim()) existing.ranges.add(u.timeRange.trim());
    map.set(u.videoId, existing);
  }
  return Array.from(map.entries()).map(([videoId, val]) => ({
    videoId,
    url: val.url,
    title: val.title,
    timeRanges: Array.from(val.ranges),
  }));
}

export interface BookBatchApiResult {
  title?: string;
  subtitle?: string;
  hookQuestion?: string;
  preface?: string;
  chapters: BookChapter[];
  actionItems: ActionItem[];
  usage: TokenUsage;
}

export function assembleBookRecord(params: {
  domain: string;
  scopeLabel: string;
  subtopicFilter?: string;
  volumeNumber: number;
  includedUnits: ContentUnit[];
  remainingUnincludedCount: number;
  batchResults: BookBatchApiResult[];
}): BookRecord {
  const chapters: BookChapter[] = [];
  const actionItems: ActionItem[] = [];
  const seenActions = new Set<string>();
  let usage = createEmptyUsage();
  let title = '';
  let subtitle = '';
  let hookQuestion = '';
  let preface = '';

  for (const res of params.batchResults) {
    usage = sumUsage(usage, res.usage);
    if (!title && res.title?.trim()) title = res.title.trim();
    if (!subtitle && res.subtitle?.trim()) subtitle = res.subtitle.trim();
    if (!hookQuestion && res.hookQuestion?.trim()) hookQuestion = res.hookQuestion.trim();
    if (!preface && res.preface?.trim()) preface = res.preface.trim();

    for (const ch of res.chapters) {
      chapters.push(ch);
    }
    for (const item of res.actionItems) {
      const key = item.title.trim();
      if (key && !seenActions.has(key)) {
        seenActions.add(key);
        actionItems.push(item);
      }
    }
  }

  chapters.sort((a, b) => STAGE_ORDER[a.stage] - STAGE_ORDER[b.stage]);
  const reindexedChapters = chapters.map((ch, idx) => ({ ...ch, index: idx + 1 }));

  const fallbackTitle = params.subtopicFilter
    ? `${params.subtopicFilter} (제${params.volumeNumber}권)`
    : `${params.domain} 제${params.volumeNumber}권`;

  return {
    id: `book_${Date.now()}`,
    domain: params.domain,
    scopeLabel: params.scopeLabel,
    subtopicFilter: params.subtopicFilter,
    volumeNumber: params.volumeNumber,
    title: title || fallbackTitle,
    subtitle: subtitle || `${params.domain} 서재 · ${params.includedUnits.length}개 단위 통합`,
    hookQuestion: hookQuestion || `${params.scopeLabel}에서 놓치지 말아야 할 핵심 원리는 무엇인가?`,
    createdAt: new Date().toISOString(),
    includedUnitIds: params.includedUnits.map((u) => u.id),
    remainingUnincludedCount: params.remainingUnincludedCount,
    preface,
    chapters: reindexedChapters,
    actionItems,
    sources: buildBookSources(params.includedUnits),
    usage,
  };
}

export function countAddedAnalogies(book: BookRecord): number {
  let count = 0;
  for (const ch of book.chapters) {
    for (const p of ch.paragraphs) {
      const matches = p.match(/\[추가\]/g);
      if (matches) count += matches.length;
    }
  }
  return count;
}

export function countDisagreements(book: BookRecord): number {
  return book.chapters.reduce((sum, ch) => sum + ch.disagreements.length, 0);
}
