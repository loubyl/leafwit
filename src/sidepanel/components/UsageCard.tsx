import type { CSSProperties } from 'react';
import { useCallback, useEffect, useState } from 'react';
import { clearUsageLog, loadUsageSummary, STORAGE_KEYS } from '../../shared/storage';
import type { UsageSummary } from '../../types';
import { Icon } from './Icons';

interface UsageCardProps {
  onAnnounce: (msg: string) => void;
}

export function UsageCard({ onAnnounce }: UsageCardProps) {
  const [summary, setSummary] = useState<UsageSummary>({
    onDevice: 0,
    cloud: 0,
    total: 0,
    charsOnDevice: 0,
  });

  const refresh = useCallback(async () => {
    const next = await loadUsageSummary(7);
    setSummary(next);
  }, []);

  useEffect(() => {
    void refresh();

    const handleStorageChange = (
      changes: { [key: string]: chrome.storage.StorageChange },
      areaName: string
    ) => {
      if (areaName === 'local' && STORAGE_KEYS.USAGE_LOG in changes) {
        void refresh();
      }
    };

    chrome.storage.onChanged.addListener(handleStorageChange);
    return () => {
      chrome.storage.onChanged.removeListener(handleStorageChange);
    };
  }, [refresh]);

  const handleReset = async () => {
    await clearUsageLog();
    await refresh();
    onAnnounce('Usage counts reset.');
  };

  if (summary.total === 0) {
    return (
      <div className="surface-card">
        <h3 className="card-section-title">Your AI this week</h3>
        <p className="helper-text mb-0">
          No AI requests yet this week. Explain a sentence to get started.
        </p>
      </div>
    );
  }

  const onDevicePct = Math.round((summary.onDevice / summary.total) * 100);
  const barStyle = {
    '--on-device-pct': `${(summary.onDevice / summary.total) * 100}%`,
  } as CSSProperties;

  return (
    <div className="surface-card">
      <h3 className="card-section-title">Your AI this week</h3>

      <div className="usage-columns mt-3">
        <div className="usage-stat">
          <span className="usage-number">{summary.onDevice.toLocaleString()}</span>
          <span className="usage-stat-label is-device">
            <Icon name="laptop" size={14} />
            <span>On-device</span>
          </span>
        </div>

        <div className="usage-stat">
          <span className="usage-number">{summary.cloud.toLocaleString()}</span>
          <span className="usage-stat-label is-cloud">
            <Icon name="cloud" size={14} />
            <span>Cloud</span>
          </span>
        </div>
      </div>

      <div
        className="usage-bar-track mt-3"
        role="img"
        aria-label={`${onDevicePct} percent of requests ran on this device`}
        style={barStyle}
      >
        {summary.onDevice > 0 && <div className="usage-bar-device" />}
        {summary.cloud > 0 && <div className="usage-bar-cloud" />}
      </div>

      {summary.charsOnDevice > 0 && (
        <p className="field-hint mt-3 mb-0">
          {summary.charsOnDevice.toLocaleString()} characters were processed only in this browser.
        </p>
      )}

      <div className="row-between mt-3">
        <span className="field-hint">Counts only. Your text is never stored here.</span>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => void handleReset()}>
          Reset
        </button>
      </div>
    </div>
  );
}
