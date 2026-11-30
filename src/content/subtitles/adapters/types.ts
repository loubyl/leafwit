export type SubtitleCaptureResult =
  | {
      status: 'ok';
      text: string;
      videoTitle: string;
      timestamp?: string;
    }
  | {
      status: 'image-subtitles';
      videoTitle: string;
      timestamp?: string;
      message: string;
    }
  | {
      status: 'empty';
      videoTitle: string;
      timestamp?: string;
      message: string;
    };

export interface SubtitleAdapter {
  readonly id: string;
  readonly siteName: string;
  matches(url: URL): boolean;
  findVideoElement(): HTMLVideoElement | null;
  findPlayerContainer(): HTMLElement | null;
  pauseVideo(): boolean;
  captureCurrentSubtitle(): SubtitleCaptureResult;
}

export function formatPlaybackTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const totalSec = Math.floor(seconds);
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;

  const pad2 = (n: number) => String(n).padStart(2, '0');
  if (hrs > 0) {
    return `${Math.min(99, hrs)}:${pad2(mins)}:${pad2(secs)}`;
  }
  return `${mins}:${pad2(secs)}`;
}

/**
 * Clones a caption DOM element, strips `<rt>` and `<rp>` furigana annotations so Japanese
 * kanji words are not interleaved with ruby readings, converts `<br>` to newlines,
 * and returns normalized text.
 */
export function extractTextStripRuby(el: Element): string {
  const clone = el.cloneNode(true) as Element;
  clone.querySelectorAll('rt, rp').forEach((node) => node.remove());
  clone.querySelectorAll('br').forEach((br) => br.replaceWith('\n'));

  const raw = clone.textContent ?? '';
  return raw
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
}
