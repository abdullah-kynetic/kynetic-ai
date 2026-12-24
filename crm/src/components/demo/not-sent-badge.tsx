import { Badge } from '@/components/ui/badge';
import { NOT_SENT_LABEL } from '@/server/demo/sample-remodeling';

/** The one badge a demo tenant shows on anything queued, blocked or held. Sending is off there. */
export function NotSentBadge() {
  return (
    <Badge variant='warning' data-testid='not-sent-badge'>
      {NOT_SENT_LABEL}
    </Badge>
  );
}
