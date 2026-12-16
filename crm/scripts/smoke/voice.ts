// Voice smoke (P0-10), ElevenLabs. Read-only. It never creates or places a call and never touches
// the live Alex agent: only account and agent-list reads. Run only under a named yes.
//   SMOKE_YES="Abdullah 2026-12-20" ELEVENLABS_API_KEY=... bun scripts/smoke/voice.ts
import { finish, get, need, requireYes, skip, step, type StepResult } from './_common';

requireYes('voice');
const headers = { 'xi-api-key': need('ELEVENLABS_API_KEY') };
const results: StepResult[] = [];

await step(results, 'account reachable', () => get('https://api.elevenlabs.io/v1/user', headers));
await step(results, 'agents listable', () =>
  get('https://api.elevenlabs.io/v1/convai/agents?page_size=1', headers)
);
skip(results, 'place a test call', 'never automated; a call needs its own named yes and a test number');
finish('voice', results);
