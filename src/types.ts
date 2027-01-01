export type LogicalStage = '개념' | '원인' | '방법' | '실천';

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  thoughtTokens: number;
  totalTokens: number;
}

export interface TokenUsageState extends TokenUsage {
  requestCount: number;
  softLimitTokens: number;
  bookTokenBudget: number;
  limitHit: boolean;
  limitReason: string | null;
  lastUpdatedAt: string | null;
}

export interface VideoSegmentSpec {
  index: number;
  label: string;
  startOffsetSec: number;
  endOffsetSec: number;
  startOffset: string;
  endOffset: string;
}

export interface ParsedYouTubeLink {
  raw: string;
  videoId: string | null;
  playlistId: string | null;
  canonicalUrl: string | null;
  isShort: boolean;
  kind: 'video' | 'video_with_playlist' | 'playlist_only' | 'invalid';
}

export interface QueueItem {
  videoId: string;
  url: string;
  originalUrl: string;
  isShort: boolean;
  playlistId?: string;
  status: 'pending' | 'analyzing' | 'completed' | 'failed';
  errorReason?: string;
}

export interface ParseUrlsSummary {
  totalLines: number;
  uniqueVideos: QueueItem[];
  duplicateVideoIds: string[];
  playlistIds: string[];
  invalidLines: string[];
}

export interface VideoRecord {
  videoId: string;
  url: string;
  originalUrl: string;
  isShort: boolean;
  title: string;
  thumbnailUrl: string;
  preDomain?: string;
  status: 'completed' | 'failed';
  errorCode?: string;
  errorReason?: string;
  durationSeconds?: number;
  segmentsAnalyzed?: string[];
  analyzedAt: string;
  unitCount: number;
  usage: TokenUsage;
}

export interface DomainCategory {
  name: string;
  aliases: string[];
  isWholeDomainException: boolean; // True for 음악 (small count, bundle entire domain into 1 book)
  createdAt: string;
  updatedAt: string;
  bookCount: number;
}

/**
 * Atomic library unit: 1 claim + evidence/examples.
 * Compressed notation may be terse/symbolic for AI writing efficiency,
 * while domain, subtopic, conditions, sourceUrl, and timeRange remain readable.
 */
export interface ContentUnit {
  id: string;
  videoId: string;
  domain: string;
  subtopic: string;
  compressedNote: string;
  conditions: string[];
  sourceUrl: string;
  sourceTitle: string;
  timeRange: string;
  included: boolean;
  includedBookId?: string;
  createdAt: string;
}

export interface SubtopicBucket {
  domain: string;
  subtopic: string;
  totalUnits: number;
  unincludedUnits: number;
  videoIds: string[];
  units: ContentUnit[];
}

export interface DomainSummary {
  domain: string;
  isWholeDomainException: boolean;
  totalUnits: number;
  unincludedUnits: number;
  videoCount: number;
  bookCount: number;
  subtopics: SubtopicBucket[];
}

export interface DisagreementPosition {
  videoId: string;
  sourceLabel: string;
  timeRange: string;
  stance: string;
}

export interface DisagreementItem {
  issue: string;
  positions: DisagreementPosition[];
}

export interface DiagramNode {
  title: string;
  detail: string;
  group?: string;
}

export interface BookDiagram {
  caption: string;
  type: 'flow' | 'matrix' | 'hierarchy';
  nodes: DiagramNode[];
}

export interface ComparisonTable {
  caption: string;
  headers: string[];
  rows: string[][];
}

export interface SourceRef {
  videoId: string;
  url: string;
  label: string;
  timeRange: string;
}

export interface BookChapter {
  index: number;
  stage: LogicalStage;
  subtopic: string;
  chapterTitle: string;
  keyInsight: string;
  paragraphs: string[];
  disagreements: DisagreementItem[];
  diagram?: BookDiagram;
  comparisonTable?: ComparisonTable;
  conditionsNote?: string;
  sourceRefs: SourceRef[];
}

export interface ActionItem {
  stage: LogicalStage;
  title: string;
  condition: string;
  practice: string;
}

export interface BookSource {
  videoId: string;
  url: string;
  title: string;
  timeRanges: string[];
}

export interface BookRecord {
  id: string;
  domain: string;
  scopeLabel: string; // e.g. '분야 전체 (예외)' for 음악, or specific subtopic name
  subtopicFilter?: string;
  volumeNumber: number;
  title: string;
  subtitle: string;
  hookQuestion: string;
  createdAt: string;
  includedUnitIds: string[];
  remainingUnincludedCount: number;
  preface: string;
  chapters: BookChapter[];
  actionItems: ActionItem[];
  sources: BookSource[];
  usage: TokenUsage;
}

export interface LibraryState {
  rawUrls: string;
  videos: Record<string, VideoRecord>;
  domains: Record<string, DomainCategory>;
  units: ContentUnit[];
  books: BookRecord[];
  tokenUsage: TokenUsageState;
}

export interface BackupPayload {
  version: 2;
  exportedAt: string;
  rawUrls: string;
  videos: Record<string, VideoRecord>;
  domains: Record<string, DomainCategory>;
  units: ContentUnit[];
  books: BookRecord[];
  tokenUsage: TokenUsageState;
}
