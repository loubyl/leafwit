import { getLanguageName, SUPPORTED_LANGUAGES } from '../../shared/languages';
import type { LearnerLevel, NanoAvailability, UserSettings } from '../../types';
import { Icon } from './Icons';
import { UsageCard } from './UsageCard';

interface SettingsTabProps {
  settings: UserSettings;
  nanoAvailability: NanoAvailability;
  pairSupported: boolean;
  pairReason?: string;
  onUpdateSettings: (next: UserSettings) => Promise<void>;
  onAnnounce: (msg: string) => void;
}

const LEVELS: Array<{ value: LearnerLevel; label: string }> = [
  { value: 'beginner', label: 'Beginner' },
  { value: 'intermediate', label: 'Intermediate' },
  { value: 'advanced', label: 'Advanced' },
];

function formatNanoStatusPlain(availability: NanoAvailability): string {
  switch (availability) {
    case 'available':
      return 'Gemini Nano is ready';
    case 'downloadable':
      return "Gemini Nano isn't downloaded yet";
    case 'downloading':
      return 'Gemini Nano is downloading';
    default:
      return "Gemini Nano isn't available on this device";
  }
}

export function SettingsTab({
  settings,
  nanoAvailability,
  pairSupported,
  pairReason,
  onUpdateSettings,
  onAnnounce,
}: SettingsTabProps) {
  const handleChange = async (patch: Partial<UserSettings>) => {
    const updated: UserSettings = { ...settings, ...patch };
    await onUpdateSettings(updated);
    onAnnounce('Preferences saved.');
  };

  return (
    <div className="tab-stack">
      <div className="surface-card">
        <h2 className="card-section-title">Language &amp; level</h2>
        <p className="helper-text">
          All explanations, translations, rewrites, flashcards, and quizzes use these preferences.
        </p>

        <div className="field-group">
          <label htmlFor="settings-learning" className="field-label">
            I&apos;m learning
          </label>
          <span id="settings-learning-hint" className="field-hint">
            Auto-detect uses Chrome&apos;s LanguageDetector API with script heuristics as fallback.
          </span>
          <div className="select-wrap">
            <select
              id="settings-learning"
              className="select-input"
              aria-describedby="settings-learning-hint"
              value={settings.learningLanguage}
              onChange={(e) => void handleChange({ learningLanguage: e.target.value })}
            >
              <option value="auto">Auto-detect source language</option>
              {SUPPORTED_LANGUAGES.map((lang) => (
                <option key={lang.code} value={lang.code}>
                  {lang.name} ({lang.nativeName})
                </option>
              ))}
            </select>
            <span className="select-chevron">
              <Icon name="chevron-down" size={14} />
            </span>
          </div>
        </div>

        <div className="field-group">
          <label htmlFor="settings-explain" className="field-label">
            Explain in
          </label>
          <span id="settings-explain-hint" className="field-hint">
            Defaults to your browser language — change anytime.
          </span>
          <div className="select-wrap">
            <select
              id="settings-explain"
              className="select-input"
              aria-describedby="settings-explain-hint"
              value={settings.explainLanguage}
              onChange={(e) => void handleChange({ explainLanguage: e.target.value })}
            >
              {SUPPORTED_LANGUAGES.map((lang) => (
                <option key={lang.code} value={lang.code}>
                  {lang.name} ({lang.nativeName})
                </option>
              ))}
            </select>
            <span className="select-chevron">
              <Icon name="chevron-down" size={14} />
            </span>
          </div>
        </div>

        <div className="field-group">
          <span id="settings-level-label" className="field-label">
            Learner level
          </span>
          <div
            className="segmented-track"
            role="radiogroup"
            aria-labelledby="settings-level-label"
          >
            {LEVELS.map((lv) => (
              <button
                key={lv.value}
                type="button"
                role="radio"
                aria-checked={settings.learnerLevel === lv.value}
                className="segmented-item"
                onClick={() => void handleChange({ learnerLevel: lv.value })}
              >
                {lv.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="surface-card">
        <h3 className="card-section-title">Subtitle mode</h3>
        <p className="helper-text">
          Overlays an <strong>Explain line</strong> button on YouTube and Netflix and listens for{' '}
          <strong>⌥L</strong> to pause and capture DOM subtitles (never audio).
        </p>

        <div className="field-group">
          <label htmlFor="settings-subtitle-enabled" className="toggle-label">
            <input
              id="settings-subtitle-enabled"
              type="checkbox"
              className="toggle-checkbox"
              checked={settings.subtitleModeEnabled}
              onChange={(e) => void handleChange({ subtitleModeEnabled: e.target.checked })}
            />
            <span>Enable Subtitle mode &amp; ⌥L shortcut</span>
          </label>
        </div>

        <div className="field-group">
          <label htmlFor="settings-subtitle-lang" className="field-label">
            Subtitle translation language
          </label>
          <span id="settings-subtitle-lang-hint" className="field-hint">
            Defaults to Spanish; configurable for any language pair.
          </span>
          <div className="select-wrap">
            <select
              id="settings-subtitle-lang"
              className="select-input"
              aria-describedby="settings-subtitle-lang-hint"
              value={settings.subtitleExplainLanguage}
              onChange={(e) => void handleChange({ subtitleExplainLanguage: e.target.value })}
            >
              {SUPPORTED_LANGUAGES.map((lang) => (
                <option key={lang.code} value={lang.code}>
                  {lang.name} ({lang.nativeName})
                </option>
              ))}
            </select>
            <span className="select-chevron">
              <Icon name="chevron-down" size={14} />
            </span>
          </div>
        </div>
      </div>

      <div className="surface-card">
        <h3 className="card-section-title">Hybrid AI status</h3>
        <div className="meta-grid mt-2">
          <div className="meta-item">
            <Icon name="laptop" size={18} />
            <span>{formatNanoStatusPlain(nanoAvailability)}</span>
          </div>
          <div className="meta-item">
            <Icon name={pairSupported ? 'check' : 'cloud'} size={18} />
            <span>{pairSupported ? 'Runs on this device' : 'Runs in the cloud'}</span>
          </div>
        </div>
        <p className="route-reason">
          {settings.learningLanguage === 'auto'
            ? `Source language is auto-detected per selection → explained in ${getLanguageName(settings.explainLanguage)} (${getLanguageName(settings.subtitleExplainLanguage)} for subtitles).`
            : pairSupported
              ? `${getLanguageName(settings.learningLanguage)} → ${getLanguageName(settings.explainLanguage)} is supported by on-device Gemini Nano.`
              : pairReason ||
                `${getLanguageName(settings.learningLanguage)} → ${getLanguageName(settings.explainLanguage)} routes to Gemini Cloud.`}
        </p>
      </div>

      <UsageCard onAnnounce={onAnnounce} />
    </div>
  );
}
