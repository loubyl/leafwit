import {
  extractTextStripRuby,
  formatPlaybackTime,
  type SubtitleAdapter,
  type SubtitleCaptureResult,
} from './types';

/**
 * Isolated Netflix DOM selectors.
 * Update only this file if Netflix changes its timedtext or player markup.
 */
const NETFLIX_SELECTORS = {
  playerContainers: [
    '.watch-video--player-view',
    '.watch-video',
    '[data-uia="player"]',
    '.NFPlayer',
  ],
  videos: [
    '.watch-video video',
    '[data-uia="player"] video',
    'video',
  ],
  timedTextRoot: '.player-timedtext',
  textContainers: [
    '.player-timedtext .player-timedtext-text-container',
    '[data-uia="player"] .player-timedtext-text-container',
  ],
  imageSubtitleNodes: [
    '.player-timedtext svg image',
    '.player-timedtext image',
    '.player-timedtext img',
    '.player-timedtext svg',
    '.player-timedtext canvas',
  ],
  titles: [
    '[data-uia="video-title"]',
    '.video-title',
  ],
} as const;

function queryFirst<T extends Element>(selectors: readonly string[]): T | null {
  for (const sel of selectors) {
    const found = document.querySelector<T>(sel);
    if (found) return found;
  }
  return null;
}

function getNetflixTitle(): string {
  for (const sel of NETFLIX_SELECTORS.titles) {
    const el = document.querySelector(sel);
    if (el) {
      // Netflix often puts episode number/name in child spans/h4s without spaces between tags
      const parts = Array.from(el.children ?? [])
        .map((c) => c.textContent?.trim() ?? '')
        .filter(Boolean);
      if (parts.length > 0) {
        return parts.join(' — ');
      }
      const raw = el.textContent?.trim();
      if (raw) return raw;
    }
  }
  return document.title.replace(/\s*-\s*Netflix$/i, '').trim() || 'Netflix';
}

/**
 * Detects IMSC1 / bitmap / SVG image-rendered subtitles on Netflix
 * (frequently used on Japanese vertical or stylized subtitle tracks).
 */
function hasImageRenderedSubtitle(): boolean {
  for (const sel of NETFLIX_SELECTORS.imageSubtitleNodes) {
    const nodes = Array.from(document.querySelectorAll(sel));
    for (const node of nodes) {
      const tag = node.tagName.toLowerCase();
      if (tag === 'image' || tag === 'img') {
        const href =
          node.getAttribute('href') ||
          node.getAttribute('xlink:href') ||
          node.getAttribute('src');
        if (href) return true;
      }
      if (tag === 'svg') {
        // Check for rendered SVG graphics or non-empty bounding box inside timedtext
        if (node.querySelector('image, path, g, use')) {
          return true;
        }
      }
      const rect = node.getBoundingClientRect?.();
      if (rect && rect.width > 4 && rect.height > 4) {
        return true;
      }
    }
  }
  return false;
}

export const netflixSubtitleAdapter: SubtitleAdapter = {
  id: 'netflix',
  siteName: 'Netflix',

  matches(url: URL): boolean {
    return /(^|\.)netflix\.com$/i.test(url.hostname);
  },

  findVideoElement(): HTMLVideoElement | null {
    return queryFirst<HTMLVideoElement>(NETFLIX_SELECTORS.videos);
  },

  findPlayerContainer(): HTMLElement | null {
    return queryFirst<HTMLElement>(NETFLIX_SELECTORS.playerContainers);
  },

  pauseVideo(): boolean {
    const video = this.findVideoElement();
    if (video && !video.paused) {
      video.pause();
      return true;
    }
    return false;
  },

  captureCurrentSubtitle(): SubtitleCaptureResult {
    const video = this.findVideoElement();
    const timestamp = video ? formatPlaybackTime(video.currentTime) : undefined;
    const videoTitle = getNetflixTitle();

    const containers = Array.from(
      document.querySelectorAll(NETFLIX_SELECTORS.textContainers.join(', '))
    );

    const lines: string[] = [];
    for (const container of containers) {
      const extracted = extractTextStripRuby(container);
      if (extracted && !lines.includes(extracted)) {
        lines.push(extracted);
      }
    }

    // Fallback: direct text spans under .player-timedtext if inner container class changed
    if (lines.length === 0) {
      const root = document.querySelector(NETFLIX_SELECTORS.timedTextRoot);
      if (root) {
        const fallbackText = extractTextStripRuby(root);
        if (fallbackText) {
          lines.push(fallbackText);
        }
      }
    }

    const combined = lines.join('\n').trim();
    if (combined) {
      return {
        status: 'ok',
        text: combined,
        videoTitle,
        timestamp,
      };
    }

    if (hasImageRenderedSubtitle()) {
      return {
        status: 'image-subtitles',
        videoTitle,
        timestamp,
        message:
          'Netflix is rendering this subtitle track as images (common for some Japanese subtitle tracks) rather than selectable DOM text, so Leafwit cannot read the characters. Try switching to another subtitle track or language if text captions are available.',
      };
    }

    return {
      status: 'empty',
      videoTitle,
      timestamp,
      message:
        'No Netflix subtitle is visible right now. Make sure subtitles are enabled and capture while a line is on screen.',
    };
  },
};
