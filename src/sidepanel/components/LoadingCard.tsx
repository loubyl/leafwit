import { useEffect, useState } from 'react';
import { LeafLoader } from './LeafLoader';

interface LoadingCardProps {
  label: string;
  sublabel?: string;
  exiting?: boolean;
  onCancel?: () => void;
}

const SLOW_SUBLABEL_DELAY_MS = 6000;
const CANCEL_BUTTON_DELAY_MS = 20000;

export function LoadingCard({ label, sublabel, exiting = false, onCancel }: LoadingCardProps) {
  const [isSlow, setIsSlow] = useState(false);
  const [canCancel, setCanCancel] = useState(false);

  useEffect(() => {
    setIsSlow(false);
    setCanCancel(false);

    const slowTimer = window.setTimeout(() => {
      setIsSlow(true);
    }, SLOW_SUBLABEL_DELAY_MS);

    const cancelTimer = window.setTimeout(() => {
      setCanCancel(true);
    }, CANCEL_BUTTON_DELAY_MS);

    return () => {
      window.clearTimeout(slowTimer);
      window.clearTimeout(cancelTimer);
    };
  }, [label]);

  const displayedSublabel = isSlow ? 'Longer text takes a little more time.' : sublabel;

  return (
    <div
      className={`surface-card loading-card${exiting ? ' is-exiting' : ''}`}
      data-closing={exiting ? '' : undefined}
    >
      <LeafLoader size={40} label={label} sublabel={displayedSublabel} />
      {canCancel && onCancel && (
        <button type="button" className="btn btn-ghost btn-sm mt-3" onClick={onCancel}>
          Cancel
        </button>
      )}
    </div>
  );
}
