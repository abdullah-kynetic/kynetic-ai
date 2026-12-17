import { SettingsPage } from '../settings-page';
import { getRecordingPolicy, listRecordingPolicyHistory } from '@/server/calls/recording-policy';
import { stageScope } from '@/server/deals';
import { getEnv } from '@/server/env';
import { isModuleEnabled } from '@/server/modules';
import { headers } from 'next/headers';
import { RecordingPolicyForm } from './recording-form';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Call recording' };

const DEFAULT_DISCLOSURE = 'This call may be recorded for quality and training.';

/** SPEC-1-10 section 10: Settings > Calls > Recording. */
export default async function RecordingSettingsPage() {
  const { ctx } = await stageScope(await headers());
  const canEdit = ctx.role === 'owner' || ctx.role === 'staff' || ctx.role === 'admin';
  if (!(await isModuleEnabled(ctx, 'alex_core'))) {
    return (
      <SettingsPage
        pageTitle='Call recording'
        access={false}
        accessFallback='Calls are not switched on for this account.'
      >
        {null}
      </SettingsPage>
    );
  }
  const [policy, history] = await Promise.all([
    getRecordingPolicy(ctx),
    listRecordingPolicyHistory(ctx)
  ]);
  return (
    <SettingsPage
      pageTitle='Call recording'
      pageDescription='Whether calls are recorded, the words said at the start of each call, and how long recordings are kept.'
      access={canEdit}
    >
      <RecordingPolicyForm
        platformEnabled={getEnv().RECORDING_ENABLED}
        initial={
          policy ?? {
            recordingEnabled: false,
            disclosureText: DEFAULT_DISCLOSURE,
            disclosureVersion: '',
            playDisclosureEveryCall: true,
            twoPartyMode: 'disclose_all',
            recordingRetentionDays: 30
          }
        }
        hasPolicy={policy !== null}
        history={history}
      />
    </SettingsPage>
  );
}
