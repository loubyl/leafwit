import { STORAGE_KEYS } from '../../shared/storage';
import type { ExtensionMessage, UserSettings } from '../../types';
import { LUCIDE_LEAF_14_SVG, SHADOW_TOKENS_CSS } from '../shadow-tokens';
import { getSubtitleAdapterForUrl } from './adapters';
import type { SubtitleAdapter } from './adapters/types';

const SUBTITLE_HOST_ID = 'leafwit-subtitle-overlay-host';
const MAX_SUBTITLE_LENGTH = 2400;

const SUBTITLE_SHADOW_CSS = `
  ${SHADOW_TOKENS_CSS}

  :host {
    z-index: 2147483645;
  }

  .lw-sub-btn {
    position: fixed;
    left: var(--lw-sub-left, -9999px);
    top: var(--lw-sub-top, -9999px);
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-block-size: 32px;
    padding: 5px 10px 5px 10px;
    border-radius: 999px;
    border: none;
    background: var(--leaf);
    color: var(--on-leaf);
    font-family: var(--font-sans);
    font-size: 0.8125rem;
    font-weight: 600;
    line-height: 1;
    cursor: pointer;
    pointer-events: auto;
    box-shadow: var(--shadow-float);
    transition: background-color 0.14s ease, transform 0.14s ease;
    user-select: none;
  }

  .lw-sub-btn[hidden] {
    display: none !important;
  }

  .lw-sub-btn:hover {
    background: var(--leaf-strong);
  }

  .lw-sub-btn:focus-visible {
    outline: 2px solid var(--leaf);
    outline-offset: 2px;
  }

  .lw-sub-kbd {
    font-size: 0.6875rem;
    font-weight: 600;
    padding: 2px 6px;
    border-radius: 999px;
    background: var(--leaf-strong);
    color: var(--on-leaf);
    line-height: 1.2;
  }
`;

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName.toLowerCase();
  return tag === 'input' || tag === 'textarea' || tag === 'select';
}

export class SubtitleModeController {
  private adapter: SubtitleAdapter | null = null;
  private enabled = true;
  private hostEl: HTMLDivElement | null = null;
  private shadowRootEl: ShadowRoot | null = null;
  private overlayBtn: HTMLButtonElement | null = null;
  private rafId: number | null = null;
  private domObserver: MutationObserver | null = null;
  private onToast: (msg: string) => void;

  constructor(onToast: (msg: string) => void) {
    this.onToast = onToast;
  }

  public async init(): Promise<void> {
    this.adapter = getSubtitleAdapterForUrl(window.location.href);
    if (!this.adapter) {
      return;
    }

    await this.syncSettingsFromStorage();
    this.mountOverlayHost();
    this.updateOverlayPosition();

    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local') return;
      const settingsChange = changes[STORAGE_KEYS.SETTINGS];
      if (settingsChange?.newValue) {
        const next = settingsChange.newValue as Partial<UserSettings>;
        this.enabled = next.subtitleModeEnabled ?? true;
        this.scheduleLayoutSync();
      }
    });

    window.addEventListener('resize', this.scheduleLayoutSync, { passive: true });
    window.addEventListener('scroll', this.scheduleLayoutSync, { passive: true });
    document.addEventListener('fullscreenchange', this.handleFullscreenChange);
    document.addEventListener('keydown', this.handleKeyDown, true);

    this.domObserver = new MutationObserver(() => {
      this.scheduleLayoutSync();
    });
    if (document.body) {
      this.domObserver.observe(document.body, { childList: true, subtree: true });
    }
  }

  private async syncSettingsFromStorage(): Promise<void> {
    try {
      const data = await chrome.storage.local.get(STORAGE_KEYS.SETTINGS);
      const stored = data[STORAGE_KEYS.SETTINGS] as Partial<UserSettings> | undefined;
      this.enabled = stored?.subtitleModeEnabled ?? true;
    } catch {
      this.enabled = true;
    }
  }

  private mountOverlayHost(): void {
    if (this.shadowRootEl || document.getElementById(SUBTITLE_HOST_ID)) {
      return;
    }

    const host = document.createElement('div');
    host.id = SUBTITLE_HOST_ID;
    const shadow = host.attachShadow({ mode: 'closed' });
    this.shadowRootEl = shadow;

    const style = document.createElement('style');
    style.textContent = SUBTITLE_SHADOW_CSS;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'lw-sub-btn';
    btn.hidden = true;
    btn.setAttribute(
      'aria-label',
      'Explain line in Leafwit (Shortcut: Option+L or Alt+L)'
    );
    btn.innerHTML = `${LUCIDE_LEAF_14_SVG}<span>Explain line</span><span class="lw-sub-kbd" aria-hidden="true">⌥L</span>`;

    btn.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
    });
    btn.addEventListener('mousedown', (e) => {
      e.stopPropagation();
    });
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.triggerSubtitleCapture();
    });

    shadow.append(style, btn);
    (document.documentElement || document.body).appendChild(host);

    this.hostEl = host;
    this.overlayBtn = btn;
  }

  private handleFullscreenChange = (): void => {
    if (!this.hostEl) return;
    const fsRoot = document.fullscreenElement || document.documentElement;
    if (fsRoot && this.hostEl.parentElement !== fsRoot) {
      fsRoot.appendChild(this.hostEl);
    }
    this.scheduleLayoutSync();
  };

  private handleKeyDown = (e: KeyboardEvent): void => {
    if (!this.enabled || !this.adapter) return;
    if (isTypingTarget(e.target)) return;

    if (e.altKey && !e.ctrlKey && !e.metaKey && e.code === 'KeyL') {
      const video = this.adapter.findVideoElement();
      if (!video) return;
      e.preventDefault();
      e.stopPropagation();
      this.triggerSubtitleCapture();
    }
  };

  private triggerSubtitleCapture(): void {
    if (!this.adapter) return;

    this.adapter.pauseVideo();
    const outcome = this.adapter.captureCurrentSubtitle();

    if (outcome.status === 'ok') {
      const clippedText = outcome.text.slice(0, MAX_SUBTITLE_LENGTH);
      const msg: ExtensionMessage = {
        type: 'LEAFWIT_OPEN_WITH_SELECTION',
        payload: {
          text: clippedText,
          pageTitle: outcome.videoTitle.slice(0, 300),
          pageUrl: window.location.href,
          sourceType: 'subtitle',
          videoTimestamp: outcome.timestamp,
        },
      };
      chrome.runtime.sendMessage(msg, () => {
        void chrome.runtime.lastError;
      });
      this.onToast(
        `Paused at ${outcome.timestamp || 'current line'} — explaining in Leafwit`
      );
      return;
    }

    if (outcome.status === 'image-subtitles') {
      const msg: ExtensionMessage = {
        type: 'LEAFWIT_OPEN_SUBTITLE_NOTICE',
        payload: {
          pageTitle: outcome.videoTitle.slice(0, 300),
          pageUrl: window.location.href,
          videoTimestamp: outcome.timestamp,
          notice: outcome.message,
        },
      };
      chrome.runtime.sendMessage(msg, () => {
        void chrome.runtime.lastError;
      });
      this.onToast('Subtitles rendered as images — see Leafwit panel');
      return;
    }

    this.onToast(outcome.message);
  }

  private scheduleLayoutSync = (): void => {
    if (this.rafId !== null) return;
    this.rafId = window.requestAnimationFrame(() => {
      this.rafId = null;
      this.updateOverlayPosition();
    });
  };

  private updateOverlayPosition(): void {
    if (!this.overlayBtn) return;

    this.adapter = getSubtitleAdapterForUrl(window.location.href);
    if (!this.enabled || !this.adapter) {
      this.overlayBtn.hidden = true;
      return;
    }

    const video = this.adapter.findVideoElement();
    const container = this.adapter.findPlayerContainer() ?? video;
    if (!video || !container) {
      this.overlayBtn.hidden = true;
      return;
    }

    const rect = container.getBoundingClientRect();
    if (rect.width < 240 || rect.height < 140 || rect.bottom < 60 || rect.top > window.innerHeight - 60) {
      this.overlayBtn.hidden = true;
      return;
    }

    const btnWidth = 148;
    const left = Math.max(12, Math.min(window.innerWidth - btnWidth - 16, rect.right - btnWidth - 18));
    const top = Math.max(12, rect.top + 16);

    this.overlayBtn.style.setProperty('--lw-sub-left', `${Math.round(left)}px`);
    this.overlayBtn.style.setProperty('--lw-sub-top', `${Math.round(top)}px`);
    this.overlayBtn.hidden = false;
  }
}
