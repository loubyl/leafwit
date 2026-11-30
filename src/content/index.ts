import { SelectionPillController } from './selection-pill';
import { SubtitleModeController } from './subtitles/manager';
import type { ExtensionMessage } from '../types';

(function initLeafwitContentScript() {
  const pill = new SelectionPillController();
  pill.mount();

  const subtitleController = new SubtitleModeController((msg) => {
    pill.showToast(msg);
  });
  void subtitleController.init();

  chrome.runtime.onMessage.addListener((message: ExtensionMessage, sender, sendResponse) => {
    if (sender.id !== chrome.runtime.id) {
      return false;
    }
    if (message?.type === 'LEAFWIT_CONTEXT_MENU_FEEDBACK') {
      pill.showToast('Sent selection to Leafwit Side Panel');
      sendResponse({
        pageTitle: (document.title || '').slice(0, 300),
        pageUrl: window.location.href,
      });
      return false;
    }
    return false;
  });
})();
