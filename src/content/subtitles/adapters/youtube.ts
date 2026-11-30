import {
  extractTextStripRuby,
  formatPlaybackTime,
  type SubtitleAdapter,
  type SubtitleCaptureResult,
} from './types';

/**
 * Isolated YouTube DOM selectors.
 * Update only this file if YouTube changes its caption or player markup.
 */
const YOUTUBE_SELECTORS = {
  playerContainers: ['#movie_player', '.html5-video-player', 'ytd-player'],
  videos: [
    '#movie_player video.html5-main-video',
    'video.html5-main-video',
    'ytd-player video',
  ],
  captionLines: [
    '.ytp-caption-window-container .caption-visual-line',
    '.ytp-caption-window-container .ytp-caption-segment',
  ],
  subtitlesToggleBtn: '.ytp-subtitles-button',
  videoTitles: [
    'ytd-watch-metadata h1 yt-formatted-string',
    '#above-the-fold #title h1',
    '.ytp-title-link',
  ],
} as const;

function queryFirst<T extends Element>(selectors: readonly string[]): T | null {
  for (const sel of selectors) {
    const found = document.querySelector<T>(sel);
    if (found) return found;
  }
  return null;
}

function getYouTubeTitle(): string {
  for (const sel of YOUTUBE_SELECTORS.videoTitles) {
    const el = document.querySelector(sel);
    const text = el?.textContent?.trim();
    if (text) return text;
  }
  return document.title.replace(/^\(\d+\)\s*/, '').replace(/\s*-\s*YouTube$/i, '').trim() || 'YouTube Video';
}

export const youtubeSubtitleAdapter: SubtitleAdapter = {
  id: 'youtube',
  siteName: 'YouTube',

  matches(url: URL): boolean {
    return /(^|\.)youtube\.com$/i.test(url.hostname);
  },

  findVideoElement(): HTMLVideoElement | null {
    return queryFirst<HTMLVideoElement>(YOUTUBE_SELECTORS.videos);
  },

  findPlayerContainer(): HTMLElement | null {
    return queryFirst<HTMLElement>(YOUTUBE_SELECTORS.playerContainers);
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
    const videoTitle = getYouTubeTitle();

    // Prefer visual lines so multi-word segments on the same line join cleanly
    const visualLines = Array.from(
      document.querySelectorAll('.ytp-caption-window-container .caption-visual-line')
    );

    const lines: string[] = [];
    if (visualLines.length > 0) {
      for (const lineEl of visualLines) {
        const lineText = extractTextStripRuby(lineEl);
        if (lineText && !lines.includes(lineText)) {
          lines.push(lineText);
        }
      }
    } else {
      const segments = Array.from(
        document.querySelectorAll('.ytp-caption-window-container .ytp-caption-segment')
      );
      const joined = segments
        .map((seg) => extractTextStripRuby(seg))
        .filter(Boolean)
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (joined) {
        lines.push(joined);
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

    const ccBtn = document.querySelector(YOUTUBE_SELECTORS.subtitlesToggleBtn);
    const ccDisabled = ccBtn?.getAttribute('aria-pressed') === 'false';

    return {
      status: 'empty',
      videoTitle,
      timestamp,
      message: ccDisabled
        ? 'YouTube captions (CC) are turned off. Enable CC on the video player and click Leafwit when a line appears.'
        : 'No caption line is displayed at this moment. Play until dialogue appears on screen and try again.',
    };
  },
};
