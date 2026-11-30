import { netflixSubtitleAdapter } from './netflix';
import type { SubtitleAdapter } from './types';
import { youtubeSubtitleAdapter } from './youtube';

export const SUBTITLE_ADAPTERS: readonly SubtitleAdapter[] = [
  youtubeSubtitleAdapter,
  netflixSubtitleAdapter,
];

export function getSubtitleAdapterForUrl(urlStr: string): SubtitleAdapter | null {
  try {
    const parsed = new URL(urlStr);
    return SUBTITLE_ADAPTERS.find((adapter) => adapter.matches(parsed)) ?? null;
  } catch {
    return null;
  }
}
