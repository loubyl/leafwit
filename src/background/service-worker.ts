import { savePendingSelection } from '../shared/storage';
import type { ExtensionMessage, PendingSelection } from '../types';

const CONTEXT_MENU_ID = 'leafwit-explain-selection';
const MAX_SELECTION_CHARS = 2400;
const MAX_PAGE_TITLE_CHARS = 300;
const MAX_NOTICE_CHARS = 500;
const VIDEO_TIMESTAMP_RE = /^\d{1,2}:\d{2}(:\d{2})?$/;
const SELECTION_TOO_LONG_NOTICE = 'Select a shorter passage (up to 2,400 characters).';

function sanitizePageTitle(rawTitle: string, fallbackUrl?: string): string {
  const trimmed = rawTitle.trim();
  const base = trimmed || deriveFallbackTitle(fallbackUrl);
  return base.slice(0, MAX_PAGE_TITLE_CHARS);
}

function deriveFallbackTitle(urlStr?: string): string {
  if (!urlStr) return 'Web page';
  try {
    const parsed = new URL(urlStr);
    return parsed.hostname.replace(/^www\./, '') || 'Web page';
  } catch {
    return 'Web page';
  }
}

function generateId(): string {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return `sel-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

async function setupExtension(): Promise<void> {
  try {
    await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
  } catch (err) {
    console.error('[Leafwit] Failed to set side panel behavior:', err);
  }

  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: CONTEXT_MENU_ID,
      title: 'Explain "%s" with Leafwit',
      contexts: ['selection'],
    });
  });
}

chrome.runtime.onInstalled.addListener(() => {
  void setupExtension();
});

chrome.runtime.onStartup.addListener(() => {
  void setupExtension();
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId !== CONTEXT_MENU_ID || !info.selectionText?.trim()) {
    return;
  }

  // Open Side Panel synchronously on the first turn before any `await` so user gesture is preserved
  const openPromise =
    tab?.windowId !== undefined
      ? chrome.sidePanel.open({ windowId: tab.windowId })
      : tab?.id !== undefined
        ? chrome.sidePanel.open({ tabId: tab.id })
        : Promise.resolve();

  const selectedText = info.selectionText.trim();
  const pageUrl = info.pageUrl || '';

  void (async () => {
    try {
      await openPromise;
    } catch (err) {
      console.error('[Leafwit] Context menu sidePanel.open failed:', err);
    }

    if (selectedText.length > MAX_SELECTION_CHARS) {
      const pending: PendingSelection = {
        id: generateId(),
        text: '',
        pageTitle: sanitizePageTitle('', pageUrl),
        pageUrl,
        createdAt: Date.now(),
        sourceType: 'webpage',
        notice: SELECTION_TOO_LONG_NOTICE,
      };

      await savePendingSelection(pending);

      try {
        await chrome.runtime.sendMessage({
          type: 'LEAFWIT_SELECTION_SAVED',
          payload: pending,
        } satisfies ExtensionMessage);
      } catch {
        // Side panel reads from chrome.storage.local on boot
      }
      return;
    }

    let rawPageTitle = '';

    // Ask content script for exact document.title + trigger visual toast confirmation
    if (tab?.id !== undefined) {
      try {
        const resp = (await chrome.tabs.sendMessage(tab.id, {
          type: 'LEAFWIT_CONTEXT_MENU_FEEDBACK',
          payload: { text: selectedText },
        } satisfies ExtensionMessage)) as { pageTitle?: string; pageUrl?: string } | undefined;

        if (typeof resp?.pageTitle === 'string') {
          rawPageTitle = resp.pageTitle;
        }
      } catch {
        // Content script may not be injected on restricted pages or pre-install tabs; fallback title is fine
      }
    }

    const pending: PendingSelection = {
      id: generateId(),
      text: selectedText,
      pageTitle: sanitizePageTitle(rawPageTitle, pageUrl),
      pageUrl,
      createdAt: Date.now(),
      sourceType: 'webpage',
    };

    await savePendingSelection(pending);

    try {
      await chrome.runtime.sendMessage({
        type: 'LEAFWIT_SELECTION_SAVED',
        payload: pending,
      } satisfies ExtensionMessage);
    } catch {
      // Side panel reads from chrome.storage.local on boot
    }
  })();
});

function isValidOpenSelectionPayload(
  payload: unknown
): payload is Extract<ExtensionMessage, { type: 'LEAFWIT_OPEN_WITH_SELECTION' }>['payload'] {
  if (!payload || typeof payload !== 'object') return false;
  const p = payload as Record<string, unknown>;

  if (typeof p.text !== 'string' || p.text.trim().length === 0 || p.text.length > MAX_SELECTION_CHARS) {
    return false;
  }
  if (typeof p.pageUrl !== 'string' || typeof p.pageTitle !== 'string') {
    return false;
  }
  if (p.sourceType !== 'webpage' && p.sourceType !== 'subtitle') {
    return false;
  }
  if (
    p.videoTimestamp !== undefined &&
    (typeof p.videoTimestamp !== 'string' || !VIDEO_TIMESTAMP_RE.test(p.videoTimestamp))
  ) {
    return false;
  }
  if (p.notice !== undefined && (typeof p.notice !== 'string' || p.notice.length > MAX_NOTICE_CHARS)) {
    return false;
  }
  return true;
}

function isValidSubtitleNoticePayload(
  payload: unknown
): payload is Extract<ExtensionMessage, { type: 'LEAFWIT_OPEN_SUBTITLE_NOTICE' }>['payload'] {
  if (!payload || typeof payload !== 'object') return false;
  const p = payload as Record<string, unknown>;

  if (typeof p.notice !== 'string' || p.notice.trim().length === 0 || p.notice.length > MAX_NOTICE_CHARS) {
    return false;
  }
  if (typeof p.pageUrl !== 'string' || typeof p.pageTitle !== 'string') {
    return false;
  }
  if (
    p.videoTimestamp !== undefined &&
    (typeof p.videoTimestamp !== 'string' || !VIDEO_TIMESTAMP_RE.test(p.videoTimestamp))
  ) {
    return false;
  }
  return true;
}

chrome.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id || !sender.tab) {
    return false;
  }

  if (!message || typeof message !== 'object') {
    sendResponse({ ok: false });
    return false;
  }

  const msg = message as { type?: unknown; payload?: unknown };

  if (msg.type === 'LEAFWIT_OPEN_WITH_SELECTION') {
    if (!isValidOpenSelectionPayload(msg.payload)) {
      sendResponse({ ok: false });
      return false;
    }

    const payload = msg.payload;

    // MUST remain synchronous before any `await` so user gesture propagates from content script click
    const openPromise =
      sender.tab.windowId !== undefined
        ? chrome.sidePanel.open({ windowId: sender.tab.windowId })
        : sender.tab.id !== undefined
          ? chrome.sidePanel.open({ tabId: sender.tab.id })
          : Promise.resolve();

    void (async () => {
      try {
        await openPromise;
        const pending: PendingSelection = {
          id: generateId(),
          text: payload.text.trim(),
          pageTitle: sanitizePageTitle(payload.pageTitle, payload.pageUrl),
          pageUrl: payload.pageUrl,
          createdAt: Date.now(),
          sourceType: payload.sourceType,
          videoTimestamp: payload.videoTimestamp,
          notice: payload.notice?.trim() || undefined,
        };

        await savePendingSelection(pending);

        try {
          await chrome.runtime.sendMessage({
            type: 'LEAFWIT_SELECTION_SAVED',
            payload: pending,
          } satisfies ExtensionMessage);
        } catch {
          // Side panel listens to chrome.storage.onChanged & loads initial pending selection on mount
        }

        sendResponse({ ok: true });
      } catch (err) {
        console.error('[Leafwit] Failed handling LEAFWIT_OPEN_WITH_SELECTION:', err);
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    })();

    return true;
  }

  if (msg.type === 'LEAFWIT_OPEN_SUBTITLE_NOTICE') {
    if (!isValidSubtitleNoticePayload(msg.payload)) {
      sendResponse({ ok: false });
      return false;
    }

    const payload = msg.payload;

    const openPromise =
      sender.tab.windowId !== undefined
        ? chrome.sidePanel.open({ windowId: sender.tab.windowId })
        : sender.tab.id !== undefined
          ? chrome.sidePanel.open({ tabId: sender.tab.id })
          : Promise.resolve();

    void (async () => {
      try {
        await openPromise;
        const pending: PendingSelection = {
          id: generateId(),
          text: '',
          pageTitle: sanitizePageTitle(payload.pageTitle, payload.pageUrl),
          pageUrl: payload.pageUrl,
          createdAt: Date.now(),
          sourceType: 'subtitle',
          videoTimestamp: payload.videoTimestamp,
          notice: payload.notice.trim(),
        };

        await savePendingSelection(pending);

        try {
          await chrome.runtime.sendMessage({
            type: 'LEAFWIT_SELECTION_SAVED',
            payload: pending,
          } satisfies ExtensionMessage);
        } catch {
          // Side panel listens to chrome.storage.onChanged & loads initial pending selection on mount
        }

        sendResponse({ ok: true });
      } catch (err) {
        console.error('[Leafwit] Failed handling LEAFWIT_OPEN_SUBTITLE_NOTICE:', err);
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    })();

    return true;
  }

  sendResponse({ ok: false });
  return false;
});
