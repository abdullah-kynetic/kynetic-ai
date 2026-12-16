import type { getWorkerDb } from '../db/client';
import { subscribe } from '../events';
import { decideMissedCall, type MissedCallDeps } from '../missed-call/service';

/**
 * F-81 / SPEC-1-08 v2. Subscribes to `call.completed` and records one decision per call. The text
 * itself goes out from the delayed `messaging.missed_call` job (missed-call/service.ts), through the
 * gate at send time. The v1 subscriber (id `missed-call-textback`, sent at once, once per call) is
 * replaced; this id is new so the two never both act.
 */
export function registerMissedCallTextbackSubscriber(
  opts: {
    db?: ReturnType<typeof getWorkerDb>;
    schedule?: MissedCallDeps['schedule'];
  } = {}
): void {
  subscribe(
    'call.completed',
    'missed-call-textback-v2',
    async (env) => {
      if (
        env.payload.direction !== 'inbound' ||
        (env.payload.outcome !== 'no_answer' && env.payload.outcome !== 'voicemail')
      ) {
        return;
      }
      const callId = env.payload.callId;
      if (typeof callId !== 'string') return;
      await decideMissedCall({ tenantId: env.tenantId, role: 'system' }, callId, {
        db: opts.db,
        schedule: opts.schedule
      });
    },
    { module: 'missed_call_textback' }
  );
}
