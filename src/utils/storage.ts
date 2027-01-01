import type { BookRecord, ContentUnit, DomainCategory, TokenUsageState, VideoRecord } from '../types';
import { createInitialTokenState } from './library';

const KEYS = {
  RAW_URLS: 'monograph_lib_urls_v2',
  VIDEOS: 'monograph_lib_videos_v2',
  DOMAINS: 'monograph_lib_domains_v2',
  UNITS: 'monograph_lib_units_v2',
  BOOKS: 'monograph_lib_books_v2',
  TOKEN_USAGE: 'monograph_lib_token_v2',
} as const;

function safeGet(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSet(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Ignore storage quota or private-mode errors cleanly.
  }
}

export function loadRawUrls(fallback: string): string {
  const saved = safeGet(KEYS.RAW_URLS);
  return saved !== null ? saved : fallback;
}

export function saveRawUrls(value: string): void {
  safeSet(KEYS.RAW_URLS, value);
}

export function loadVideos(): Record<string, VideoRecord> {
  const saved = safeGet(KEYS.VIDEOS);
  if (!saved) return {};
  try {
    const parsed = JSON.parse(saved);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, VideoRecord>)
      : {};
  } catch {
    return {};
  }
}

export function saveVideos(videos: Record<string, VideoRecord>): void {
  safeSet(KEYS.VIDEOS, JSON.stringify(videos));
}

export function loadDomains(): Record<string, DomainCategory> {
  const saved = safeGet(KEYS.DOMAINS);
  if (!saved) return {};
  try {
    const parsed = JSON.parse(saved);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, DomainCategory>)
      : {};
  } catch {
    return {};
  }
}

export function saveDomains(domains: Record<string, DomainCategory>): void {
  safeSet(KEYS.DOMAINS, JSON.stringify(domains));
}

export function loadUnits(): ContentUnit[] {
  const saved = safeGet(KEYS.UNITS);
  if (!saved) return [];
  try {
    const parsed = JSON.parse(saved);
    return Array.isArray(parsed) ? (parsed as ContentUnit[]) : [];
  } catch {
    return [];
  }
}

export function saveUnits(units: ContentUnit[]): void {
  safeSet(KEYS.UNITS, JSON.stringify(units));
}

export function loadBooks(): BookRecord[] {
  const saved = safeGet(KEYS.BOOKS);
  if (!saved) return [];
  try {
    const parsed = JSON.parse(saved);
    return Array.isArray(parsed) ? (parsed as BookRecord[]) : [];
  } catch {
    return [];
  }
}

export function saveBooks(books: BookRecord[]): void {
  safeSet(KEYS.BOOKS, JSON.stringify(books));
}

export function loadTokenUsage(): TokenUsageState {
  const saved = safeGet(KEYS.TOKEN_USAGE);
  if (!saved) return createInitialTokenState();
  try {
    const parsed = JSON.parse(saved);
    return { ...createInitialTokenState(), ...parsed };
  } catch {
    return createInitialTokenState();
  }
}

export function saveTokenUsage(state: TokenUsageState): void {
  safeSet(KEYS.TOKEN_USAGE, JSON.stringify(state));
}
