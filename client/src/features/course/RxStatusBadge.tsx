import { CircleCheckBig, CirclePause, CirclePlay, CircleSlash } from 'lucide-react';
import type { RxStatus } from '@medguard/shared';
import { Badge } from '@/shared/ui/badge';
import { useI18n } from '@/i18n';

const META = {
  active: { tone: 'brand', icon: CirclePlay },
  paused: { tone: 'caution', icon: CirclePause },
  completed: { tone: 'neutral', icon: CircleCheckBig },
  cancelled: { tone: 'outline', icon: CircleSlash },
} as const;

export function RxStatusBadge({ status }: { status: RxStatus }) {
  const { t } = useI18n();
  const m = META[status];
  return (
    <Badge tone={m.tone}>
      <m.icon aria-hidden /> {t(`rxStatus.${status}`)}
    </Badge>
  );
}
