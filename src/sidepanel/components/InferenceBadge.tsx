import type { InferenceRouteInfo } from '../../types';
import { Icon } from './Icons';

interface InferenceBadgeProps {
  route: InferenceRouteInfo;
}

export function InferenceBadge({ route }: InferenceBadgeProps) {
  if (route.source === 'none') {
    return (
      <span className="inference-badge is-none">
        <span>No AI</span>
      </span>
    );
  }

  const isOnDevice = route.source === 'on_device';

  return (
    <span className={`inference-badge ${isOnDevice ? 'is-device' : 'is-cloud'}`}>
      <Icon name={isOnDevice ? 'laptop' : 'cloud'} size={14} />
      <span>{isOnDevice ? 'On-device' : 'Cloud'}</span>
    </span>
  );
}
