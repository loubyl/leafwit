import { useEffect, useRef, useState } from 'react';
import { SUPPORTED_LANGUAGES } from '../../shared/languages';
import type { LearnerLevel, UserSettings } from '../../types';
import { Icon } from './Icons';

interface OnboardingModalProps {
  open: boolean;
  initialSettings: UserSettings;
  onComplete: (updated: UserSettings) => Promise<void>;
}

const LEVELS: Array<{ value: LearnerLevel; label: string }> = [
  { value: 'beginner', label: 'Beginner' },
  { value: 'intermediate', label: 'Intermediate' },
  { value: 'advanced', label: 'Advanced' },
];

export function OnboardingModal({ open, initialSettings, onComplete }: OnboardingModalProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const [learningLanguage, setLearningLanguage] = useState(initialSettings.learningLanguage);
  const [explainLanguage, setExplainLanguage] = useState(initialSettings.explainLanguage);
  const [learnerLevel, setLearnerLevel] = useState<LearnerLevel>(initialSettings.learnerLevel);

  useEffect(() => {
    setLearningLanguage(initialSettings.learningLanguage);
    setExplainLanguage(initialSettings.explainLanguage);
    setLearnerLevel(initialSettings.learnerLevel);
  }, [initialSettings]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await onComplete({
      ...initialSettings,
      learningLanguage,
      explainLanguage,
      learnerLevel,
      onboardingComplete: true,
    });
  };

  return (
    <dialog
      ref={dialogRef}
      className="onboarding-dialog"
      aria-labelledby="onboarding-heading"
      onCancel={(e) => {
        e.preventDefault();
        void onComplete({
          ...initialSettings,
          learningLanguage,
          explainLanguage,
          learnerLevel,
          onboardingComplete: true,
        });
      }}
    >
      <form onSubmit={handleSubmit}>
        <h1 id="onboarding-heading" className="card-section-title">
          Welcome to Leafwit
        </h1>
        <p className="helper-text">
          Choose your study languages. Leafwit runs locally on Gemini Nano when supported and falls
          back to Gemini Cloud automatically.
        </p>

        <div className="field-group">
          <label htmlFor="onboard-learning" className="field-label">
            I&apos;m learning
          </label>
          <div className="select-wrap">
            <select
              id="onboard-learning"
              className="select-input"
              value={learningLanguage}
              onChange={(e) => setLearningLanguage(e.target.value)}
            >
              <option value="auto">Auto-detect from selected text</option>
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
          <label htmlFor="onboard-explain" className="field-label">
            Explain in
          </label>
          <span id="onboard-explain-hint" className="field-hint">
            Pre-filled from your browser language — change anytime.
          </span>
          <div className="select-wrap">
            <select
              id="onboard-explain"
              className="select-input"
              aria-describedby="onboard-explain-hint"
              value={explainLanguage}
              onChange={(e) => setExplainLanguage(e.target.value)}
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
          <span id="onboard-level-label" className="field-label">
            Learner level
          </span>
          <div
            className="segmented-track"
            role="radiogroup"
            aria-labelledby="onboard-level-label"
          >
            {LEVELS.map((lv) => (
              <button
                key={lv.value}
                type="button"
                role="radio"
                aria-checked={learnerLevel === lv.value}
                className="segmented-item"
                onClick={() => setLearnerLevel(lv.value)}
              >
                {lv.label}
              </button>
            ))}
          </div>
        </div>

        <div className="btn-row mt-4">
          <button type="submit" className="btn btn-primary w-full">
            Start reading
          </button>
        </div>
      </form>
    </dialog>
  );
}
