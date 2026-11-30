import { useCallback, useEffect, useRef, useState } from 'react';
import { getLanguageName } from '../shared/languages';
import {
  addCards,
  deleteCard,
  getDefaultSettings,
  loadCards,
  loadPendingSelection,
  loadSettings,
  savePendingSelection,
  saveSettings,
  STORAGE_KEYS,
  updateCard,
} from '../shared/storage';
import type {
  ExplainResult,
  ExtensionMessage,
  GeneratedFlashcard,
  NanoAvailability,
  PendingSelection,
  ReviewCard,
  UserSettings,
} from '../types';
import { DeckTab } from './components/DeckTab';
import { Icon } from './components/Icons';
import { NanoStatusBanner } from './components/NanoStatusBanner';
import { OnboardingModal } from './components/OnboardingModal';
import { PrivateReviewTab } from './components/PrivateReviewTab';
import { ReadTab } from './components/ReadTab';
import { SettingsTab } from './components/SettingsTab';
import { useOnlineStatus } from './hooks/useOnlineStatus';
import {
  checkBaseNanoAvailability,
  checkLanguagePairAvailability,
} from './services/nano-status';

type TabKey = 'read' | 'study' | 'deck' | 'settings';

const TAB_ORDER: TabKey[] = ['read', 'study', 'deck', 'settings'];

export function App() {
  const [activeTab, setActiveTab] = useState<TabKey>('read');
  const [settings, setSettings] = useState<UserSettings>(() => getDefaultSettings());
  const [hydrated, setHydrated] = useState(false);
  const [cards, setCards] = useState<ReviewCard[]>([]);
  const [pendingSelection, setPendingSelection] = useState<PendingSelection | null>(null);

  const [nanoAvailability, setNanoAvailability] = useState<NanoAvailability>('unavailable');
  const [pairSupported, setPairSupported] = useState<boolean>(true);
  const [pairReason, setPairReason] = useState<string | undefined>(undefined);
  const isOnline = useOnlineStatus();

  const [liveMessage, setLiveMessage] = useState('');
  const tabRefs = useRef<Record<TabKey, HTMLButtonElement | null>>({
    read: null,
    study: null,
    deck: null,
    settings: null,
  });

  const announce = useCallback((msg: string) => {
    setLiveMessage(msg);
  }, []);

  const refreshNanoStatus = useCallback(async (currSettings: UserSettings) => {
    const base = await checkBaseNanoAvailability();
    setNanoAvailability(base);

    const probeInput =
      currSettings.learningLanguage === 'auto' ? 'en' : currSettings.learningLanguage;
    const pair = await checkLanguagePairAvailability(probeInput, currSettings.explainLanguage);
    setPairSupported(pair.supported);
    setPairReason(pair.reason);
  }, []);

  useEffect(() => {
    void (async () => {
      const [loadedSettings, loadedCards, initialPending] = await Promise.all([
        loadSettings(),
        loadCards(),
        loadPendingSelection(),
      ]);
      setSettings(loadedSettings);
      setCards(loadedCards);
      if (initialPending) {
        setPendingSelection(initialPending);
        setActiveTab('read');
        await savePendingSelection(null);
      }
      setHydrated(true);
      await refreshNanoStatus(loadedSettings);
    })();
  }, [refreshNanoStatus]);

  useEffect(() => {
    const handleMessage = (
      message: ExtensionMessage,
      sender: chrome.runtime.MessageSender
    ) => {
      if (sender.id && sender.id !== chrome.runtime.id) {
        return;
      }
      if (message?.type === 'LEAFWIT_SELECTION_SAVED') {
        setPendingSelection(message.payload);
        setActiveTab('read');
        void savePendingSelection(null);
      }
    };

    const handleStorageChange = (
      changes: { [key: string]: chrome.storage.StorageChange },
      areaName: string
    ) => {
      if (areaName !== 'local') return;
      const selChange = changes[STORAGE_KEYS.PENDING_SELECTION];
      if (selChange?.newValue) {
        const incoming = selChange.newValue as PendingSelection;
        setPendingSelection(incoming);
        setActiveTab('read');
        void savePendingSelection(null);
      }
    };

    chrome.runtime.onMessage.addListener(handleMessage);
    chrome.storage.onChanged.addListener(handleStorageChange);

    return () => {
      chrome.runtime.onMessage.removeListener(handleMessage);
      chrome.storage.onChanged.removeListener(handleStorageChange);
    };
  }, []);

  const handleUpdateSettings = async (next: UserSettings) => {
    setSettings(next);
    await saveSettings(next);
    await refreshNanoStatus(next);
  };

  const handleSaveSentenceCard = async (params: {
    sentence: string;
    result: ExplainResult;
    explainLanguageUsed: string;
    contextTitle?: string;
    contextUrl?: string;
    videoTimestamp?: string;
    sourceType: 'webpage' | 'subtitle';
  }) => {
    const updated = await addCards([
      {
        front: params.sentence,
        back: params.result.translation,
        meaning: params.result.meaning,
        keyWords: params.result.keyWords,
        grammarNote: params.result.grammarNote,
        sourceLanguage: params.result.sourceLanguage,
        explainLanguage: params.explainLanguageUsed,
        contextTitle: params.contextTitle,
        contextUrl: params.contextUrl,
        videoTimestamp: params.videoTimestamp,
        cardType: params.sourceType === 'subtitle' ? 'subtitle' : 'sentence',
      },
    ]);
    setCards(updated);
  };

  const handleSaveFlashcards = async (
    generated: GeneratedFlashcard[],
    packTitle: string,
    sourceLanguage: string
  ) => {
    const updated = await addCards(
      generated.map((fc) => ({
        front: fc.front,
        back: fc.back,
        grammarNote: fc.hint,
        sourceLanguage,
        explainLanguage: settings.explainLanguage,
        contextTitle: packTitle,
        cardType: 'flashcard' as const,
      }))
    );
    setCards(updated);
  };

  const handleUpdateSingleCard = async (card: ReviewCard) => {
    const updated = await updateCard(card);
    setCards(updated);
  };

  const handleDeleteSingleCard = async (cardId: string) => {
    const updated = await deleteCard(cardId);
    setCards(updated);
    announce('Card deleted.');
  };

  const handleTabKeyDown = (e: React.KeyboardEvent, currentTab: TabKey) => {
    const idx = TAB_ORDER.indexOf(currentTab);
    let nextIdx = idx;
    if (e.key === 'ArrowRight') {
      nextIdx = (idx + 1) % TAB_ORDER.length;
    } else if (e.key === 'ArrowLeft') {
      nextIdx = (idx - 1 + TAB_ORDER.length) % TAB_ORDER.length;
    } else if (e.key === 'Home') {
      nextIdx = 0;
    } else if (e.key === 'End') {
      nextIdx = TAB_ORDER.length - 1;
    } else {
      return;
    }

    e.preventDefault();
    const nextTab = TAB_ORDER[nextIdx];
    setActiveTab(nextTab);
    tabRefs.current[nextTab]?.focus();
  };

  const dueCount = cards.filter((c) => c.dueAt <= Date.now()).length;

  return (
    <>
      <div className="visually-hidden" aria-live="polite" aria-atomic="true">
        {liveMessage}
      </div>

      <header className="app-header">
        <div className="header-top">
          <div className="brand">
            <span className="brand-logo" aria-hidden="true">
              <Icon name="leaf" size={16} />
            </span>
            <h1>Leafwit</h1>
          </div>

          <button
            type="button"
            className="lang-summary-btn"
            onClick={() => setActiveTab('settings')}
            aria-label={`Language settings: ${settings.learningLanguage === 'auto' ? 'Auto' : getLanguageName(settings.learningLanguage)} to ${getLanguageName(settings.explainLanguage)}`}
          >
            <span>
              {settings.learningLanguage === 'auto'
                ? 'Auto'
                : getLanguageName(settings.learningLanguage)}{' '}
              → {getLanguageName(settings.explainLanguage)}
            </span>
            <Icon name="chevron-down" size={14} />
          </button>
        </div>

        <div className="segmented-track" role="tablist" aria-label="Leafwit views">
          <button
            ref={(el) => {
              tabRefs.current.read = el;
            }}
            id="tab-read"
            type="button"
            role="tab"
            className="segmented-item"
            aria-selected={activeTab === 'read'}
            aria-controls="panel-read"
            tabIndex={activeTab === 'read' ? 0 : -1}
            onClick={() => setActiveTab('read')}
            onKeyDown={(e) => handleTabKeyDown(e, 'read')}
          >
            Read
          </button>

          <button
            ref={(el) => {
              tabRefs.current.study = el;
            }}
            id="tab-study"
            type="button"
            role="tab"
            className="segmented-item"
            aria-selected={activeTab === 'study'}
            aria-controls="panel-study"
            tabIndex={activeTab === 'study' ? 0 : -1}
            onClick={() => setActiveTab('study')}
            onKeyDown={(e) => handleTabKeyDown(e, 'study')}
          >
            Study
          </button>

          <button
            ref={(el) => {
              tabRefs.current.deck = el;
            }}
            id="tab-deck"
            type="button"
            role="tab"
            className="segmented-item"
            aria-selected={activeTab === 'deck'}
            aria-controls="panel-deck"
            tabIndex={activeTab === 'deck' ? 0 : -1}
            onClick={() => setActiveTab('deck')}
            onKeyDown={(e) => handleTabKeyDown(e, 'deck')}
          >
            <span>Deck</span>
            {dueCount > 0 && <span className="tab-count">{dueCount}</span>}
          </button>

          <button
            ref={(el) => {
              tabRefs.current.settings = el;
            }}
            id="tab-settings"
            type="button"
            role="tab"
            className="segmented-item"
            aria-selected={activeTab === 'settings'}
            aria-controls="panel-settings"
            tabIndex={activeTab === 'settings' ? 0 : -1}
            onClick={() => setActiveTab('settings')}
            onKeyDown={(e) => handleTabKeyDown(e, 'settings')}
          >
            Settings
          </button>
        </div>
      </header>

      <main className="app-main">
        <NanoStatusBanner
          availability={nanoAvailability}
          pairSupported={pairSupported}
          pairReason={pairReason}
          isOnline={isOnline}
          settings={settings}
          onStatusRefresh={() => refreshNanoStatus(settings)}
        />

        <section
          id="panel-read"
          role="tabpanel"
          aria-labelledby="tab-read"
          hidden={activeTab !== 'read'}
        >
          <ReadTab
            pendingSelection={pendingSelection}
            settings={settings}
            nanoAvailability={nanoAvailability}
            pairSupported={pairSupported}
            pairReason={pairReason}
            isOnline={isOnline}
            onUpdateSettings={handleUpdateSettings}
            onSaveSentenceCard={handleSaveSentenceCard}
            onAnnounce={announce}
          />
        </section>

        <section
          id="panel-study"
          role="tabpanel"
          aria-labelledby="tab-study"
          hidden={activeTab !== 'study'}
        >
          <PrivateReviewTab
            settings={settings}
            nanoAvailability={nanoAvailability}
            pairSupported={pairSupported}
            pairReason={pairReason}
            isOnline={isOnline}
            onSaveFlashcards={handleSaveFlashcards}
            onAnnounce={announce}
          />
        </section>

        <section
          id="panel-deck"
          role="tabpanel"
          aria-labelledby="tab-deck"
          hidden={activeTab !== 'deck'}
        >
          <DeckTab
            cards={cards}
            loading={!hydrated}
            onUpdateCard={handleUpdateSingleCard}
            onDeleteCard={handleDeleteSingleCard}
            onAnnounce={announce}
          />
        </section>

        <section
          id="panel-settings"
          role="tabpanel"
          aria-labelledby="tab-settings"
          hidden={activeTab !== 'settings'}
        >
          <SettingsTab
            settings={settings}
            nanoAvailability={nanoAvailability}
            pairSupported={pairSupported}
            pairReason={pairReason}
            onUpdateSettings={handleUpdateSettings}
            onAnnounce={announce}
          />
        </section>
      </main>

      {hydrated && (
        <OnboardingModal
          open={!settings.onboardingComplete}
          initialSettings={settings}
          onComplete={handleUpdateSettings}
        />
      )}
    </>
  );
}
