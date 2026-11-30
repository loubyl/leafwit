import type { ExtensionMessage } from '../types';
import {
  LUCIDE_CHECK_14_SVG,
  LUCIDE_LEAF_14_SVG,
  SHADOW_TOKENS_CSS,
} from './shadow-tokens';

const ROOT_HOST_ID = 'leafwit-extension-shadow-host';
const MIN_SELECTION_LENGTH = 2;
const MAX_SELECTION_LENGTH = 2400;

const SHADOW_CSS = `
  ${SHADOW_TOKENS_CSS}

  :host {
    z-index: 2147483646;
  }

  .lw-pill {
    position: fixed;
    left: var(--lw-x, -9999px);
    top: var(--lw-y, -9999px);
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-block-size: 32px;
    padding: 6px 12px 6px 10px;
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

  .lw-pill[hidden] {
    display: none !important;
  }

  .lw-pill:hover {
    background: var(--leaf-strong);
  }

  .lw-pill:focus-visible {
    outline: 2px solid var(--leaf);
    outline-offset: 2px;
  }

  .lw-toast {
    position: fixed;
    right: 20px;
    bottom: 20px;
    display: inline-flex;
    align-items: center;
    gap: 8px;
    min-block-size: 36px;
    padding: 8px 14px;
    border-radius: 10px;
    background: var(--leaf-strong);
    color: var(--on-leaf);
    font-family: var(--font-sans);
    font-size: 0.8125rem;
    font-weight: 600;
    box-shadow: var(--shadow-float);
    pointer-events: none;
    opacity: 0;
    transform: translateY(6px);
    transition: opacity 0.18s ease, transform 0.18s ease;
  }

  @media (prefers-reduced-motion: reduce) {
    .lw-toast {
      transform: none;
    }
  }

  .lw-toast.is-visible {
    opacity: 1;
    transform: translateY(0);
  }

  .lw-toast svg {
    flex-shrink: 0;
  }
`;

function isEditableElement(node: Node | null): boolean {
  if (!node) return false;
  const el = node instanceof HTMLElement ? node : node.parentElement;
  if (!el) return false;
  if (el.isContentEditable) return true;
  const tag = el.tagName.toLowerCase();
  return tag === 'input' || tag === 'textarea' || tag === 'select';
}

export class SelectionPillController {
  private hostEl: HTMLDivElement | null = null;
  private shadowRootEl: ShadowRoot | null = null;
  private pillBtn: HTMLButtonElement | null = null;
  private toastEl: HTMLDivElement | null = null;
  private toastTextEl: HTMLSpanElement | null = null;
  private toastTimer: number | null = null;
  private rafId: number | null = null;
  private capturedText = '';

  public mount(): void {
    if (this.shadowRootEl || document.getElementById(ROOT_HOST_ID)) {
      return;
    }

    const host = document.createElement('div');
    host.id = ROOT_HOST_ID;
    const shadow = host.attachShadow({ mode: 'closed' });
    this.shadowRootEl = shadow;

    const style = document.createElement('style');
    style.textContent = SHADOW_CSS;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'lw-pill';
    btn.hidden = true;
    btn.setAttribute('aria-label', 'Explain selected text with Leafwit');
    btn.innerHTML = `${LUCIDE_LEAF_14_SVG}<span>Explain</span>`;

    // Prevent mousedown from collapsing the page's text selection before click fires
    btn.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
    });

    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const textToSend = this.capturedText.trim();
      if (!textToSend) return;

      // Synchronous sendMessage inside trusted click handler preserves user gesture for sidePanel.open()
      const message: ExtensionMessage = {
        type: 'LEAFWIT_OPEN_WITH_SELECTION',
        payload: {
          text: textToSend,
          pageTitle: document.title || '',
          pageUrl: window.location.href,
          sourceType: 'webpage',
        },
      };

      chrome.runtime.sendMessage(message, (resp?: { ok?: boolean; error?: string }) => {
        if (chrome.runtime.lastError) {
          this.showToast('Selection saved — click the Leafwit icon to view');
          return;
        }
        if (resp && resp.ok === false) {
          this.showToast('Selection ready — open Leafwit Side Panel');
          return;
        }
        this.showToast('Explaining in Leafwit');
      });

      this.hidePill();
    });

    const toast = document.createElement('div');
    toast.className = 'lw-toast';
    toast.setAttribute('role', 'status');
    toast.setAttribute('aria-live', 'polite');
    toast.innerHTML = `${LUCIDE_CHECK_14_SVG}<span></span>`;
    const toastSpan = toast.querySelector('span');

    shadow.append(style, btn, toast);
    (document.documentElement || document.body).appendChild(host);

    this.hostEl = host;
    this.pillBtn = btn;
    this.toastEl = toast;
    this.toastTextEl = toastSpan;

    document.addEventListener('mouseup', this.scheduleCheckSelection, { passive: true });
    document.addEventListener('keyup', this.scheduleCheckSelection, { passive: true });
    window.addEventListener('scroll', this.handleViewportShift, { passive: true });
    window.addEventListener('resize', this.handleViewportShift, { passive: true });
    document.addEventListener('mousedown', this.handleOutsideMouseDown, { passive: true });
  }

  public showToast(message: string): void {
    if (!this.toastEl) return;
    if (this.toastTextEl) {
      this.toastTextEl.textContent = message;
    } else {
      this.toastEl.textContent = message;
    }
    this.toastEl.classList.add('is-visible');
    if (this.toastTimer !== null) {
      window.clearTimeout(this.toastTimer);
    }
    this.toastTimer = window.setTimeout(() => {
      this.toastEl?.classList.remove('is-visible');
    }, 2400);
  }

  private handleOutsideMouseDown = (e: MouseEvent): void => {
    if (this.hostEl && e.composedPath().includes(this.hostEl)) {
      return;
    }
    this.hidePill();
  };

  private handleViewportShift = (): void => {
    if (this.pillBtn && !this.pillBtn.hidden) {
      this.hidePill();
    }
  };

  private scheduleCheckSelection = (): void => {
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
    }
    this.rafId = window.requestAnimationFrame(() => {
      this.rafId = null;
      this.evaluateSelection();
    });
  };

  private evaluateSelection(): void {
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || selection.rangeCount === 0) {
      this.hidePill();
      return;
    }

    if (isEditableElement(selection.anchorNode) || isEditableElement(selection.focusNode)) {
      this.hidePill();
      return;
    }

    const rawText = selection.toString().trim();
    if (rawText.length < MIN_SELECTION_LENGTH || rawText.length > MAX_SELECTION_LENGTH) {
      this.hidePill();
      return;
    }

    const range = selection.getRangeAt(0);
    const rect = range.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) {
      this.hidePill();
      return;
    }

    this.capturedText = rawText;

    const pillWidth = 92;
    const pillHeight = 32;
    const margin = 10;

    const left = Math.min(
      window.innerWidth - pillWidth - margin,
      Math.max(margin, rect.right - pillWidth / 2)
    );
    let top = rect.bottom + 8;

    if (top + pillHeight > window.innerHeight - margin) {
      top = Math.max(margin, rect.top - pillHeight - 8);
    }

    if (this.pillBtn) {
      this.pillBtn.style.setProperty('--lw-x', `${Math.round(left)}px`);
      this.pillBtn.style.setProperty('--lw-y', `${Math.round(top)}px`);
      this.pillBtn.hidden = false;
    }
  }

  private hidePill(): void {
    if (this.pillBtn) {
      this.pillBtn.hidden = true;
    }
  }
}
