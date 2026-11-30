import type { CSSProperties } from 'react';
import { useState } from 'react';
import type { NanoAvailability, UserSettings } from '../../types';
import { isFirebaseEnvConfigured } from '../services/firebase-ai';
import { triggerNanoDownload } from '../services/nano-status';
import { Icon } from './Icons';

interface NanoStatusBannerProps {
  availability: NanoAvailability;
  pairSupported: boolean;
  pairReason?: string;
  isOnline: boolean;
  settings: UserSettings;
  onStatusRefresh: () => Promise<void>;
}

export function NanoStatusBanner({
  availability,
  pairSupported,
  pairReason,
  isOnline,
  settings,
  onStatusRefresh,
}: NanoStatusBannerProps) {
  const [downloading, setDownloading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [downloadError, setDownloadError] = useState<string | null>(null);

  const firebaseConfigured = isFirebaseEnvConfigured();

  const handleDownloadClick = async () => {
    setDownloading(true);
    setDownloadError(null);
    try {
      await triggerNanoDownload(
        (pct) => setProgress(pct),
        settings.learningLanguage,
        settings.explainLanguage
      );
      await onStatusRefresh();
    } catch (err) {
      setDownloadError(err instanceof Error ? err.message : 'Failed to start Gemini Nano download.');
    } finally {
      setDownloading(false);
    }
  };

  const isDownloadingState = downloading || availability === 'downloading';

  let label = '';
  let toneClass = '';
  let iconName: 'laptop' | 'cloud' | 'alert-circle' = 'cloud';

  if (isDownloadingState) {
    label = `Downloading Gemini Nano (${progress}%) — Cloud fallback active`;
    toneClass = 'is-warn';
    iconName = 'laptop';
  } else if (availability === 'available' && pairSupported) {
    label = 'Gemini Nano ready on-device';
    toneClass = 'is-ready';
    iconName = 'laptop';
  } else if (availability === 'available' && !pairSupported) {
    label = pairReason || 'Current language pair uses Gemini Cloud';
    toneClass = 'is-warn';
    iconName = 'cloud';
  } else if (availability === 'downloadable') {
    label = 'Gemini Nano available for download';
    toneClass = 'is-warn';
    iconName = 'laptop';
  } else if (availability === 'unsupported-browser') {
    label = 'Prompt API unavailable — using Gemini Cloud';
    toneClass = '';
    iconName = 'cloud';
  } else {
    label = 'Gemini Nano unavailable — using Gemini Cloud';
    toneClass = '';
    iconName = 'cloud';
  }

  const progressStyle = { '--progress-pct': `${progress}%` } as CSSProperties;

  return (
    <div className="status-stack">
      {!isOnline && (
        <div className="status-strip is-warn" role="status">
          <span className="status-label">
            <Icon name={availability === 'available' ? 'laptop' : 'alert-circle'} size={14} />
            <span>
              {availability === 'available'
                ? "You're offline. Leafwit keeps working with Gemini Nano on this device."
                : "You're offline and Gemini Nano isn't ready, so explanations need a connection."}
            </span>
          </span>
        </div>
      )}

      {!firebaseConfigured && (
        <div className="status-strip is-warn" role="status">
          <span className="status-label">
            <Icon name="alert-circle" size={14} />
            <span>
              Copy <code>.env.example</code> to <code>.env</code>, add Firebase keys &amp; debug
              token, and run <code>npm run build</code>.
            </span>
          </span>
        </div>
      )}

      <div className={`status-strip ${toneClass}`}>
        <span className="status-label">
          <Icon name={iconName} size={14} />
          <span>{label}</span>
        </span>

        {availability === 'downloadable' && !isDownloadingState && (
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={handleDownloadClick}
          >
            Download
          </button>
        )}

        {isDownloadingState && (
          <div
            className="nano-progress-track"
            role="progressbar"
            aria-valuenow={progress}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label="Gemini Nano download progress"
          >
            <div className="nano-progress-fill" style={progressStyle} />
          </div>
        )}

        {downloadError && <span className="route-reason">{downloadError}</span>}
      </div>
    </div>
  );
}
