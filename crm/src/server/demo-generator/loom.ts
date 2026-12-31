import { BRAND_LINE, CTA_LABEL, ESTIMATE_DISCLAIMER, PROBLEMS } from './constants';
import type { CustomValues } from './custom-values';
import type { DemoOutputs } from './outputs';
import type { ProblemCard } from './problem-card';

/** A filled-in Loom script: 60 to 90 seconds, face on camera. Estimate beat only when sourced. */
export function buildLoomScript(input: {
  card: ProblemCard;
  values: CustomValues;
  outputs: Pick<DemoOutputs, 'estimate' | 'proof' | 'moduleTitle' | 'secondProblemLine'>;
}): string {
  const { card, values, outputs } = input;
  const name = values.business.name;
  const owner = values.business.owner_first_name || 'there';
  const info = PROBLEMS[card.mainProblem];
  const lines: string[] = [
    `# Loom script: ${name} (60 to 90 seconds, face on camera)`,
    '',
    `[0:00 to 0:10] Face on camera. "Hi ${owner}, I'm Abdullah. I looked at ${name} and built something specific for you. It's about 60 seconds."`,
    `[0:10 to 0:25] Proof beat. "Here's what I noticed: ${outputs.proof.statement.replace(/^PLACEHOLDER: /, '')}" Show the source link on screen.`,
    `[0:25 to 0:40] Building-it beat. "So I built this for you." Show the demo being built, or the build clip.`,
    `[0:40 to 1:00] The fix. Open the share link and walk through: ${outputs.moduleTitle}. ${info.module === 'room_preview' ? 'Put your current site next to the new one, then pick a room.' : 'Point at the "Not sent" badges: nothing is sent in the demo.'}`
  ];
  if (outputs.secondProblemLine)
    lines.push(`[1:00 to 1:08] Second problem, one sentence only. "${outputs.secondProblemLine}"`);
  if (outputs.estimate.status === 'estimated' && outputs.estimate.headline)
    lines.push(
      `[1:08 to 1:18] Estimate beat. "Based on your numbers and industry benchmarks, this is an estimate of ${outputs.estimate.headline}." Say it is an estimate, and show the line: "${ESTIMATE_DISCLAIMER}"`
    );
  lines.push(
    `[1:18 to 1:30] Soft close. "If you'd like to see a free custom project for ${name}, tap the button: ${CTA_LABEL}. No pressure either way."`,
    '',
    `Brand line on screen: ${BRAND_LINE}.`
  );
  return lines.join('\n');
}

export function buildLoomChecklist(values: CustomValues): string[] {
  return [
    `Open the share link and check the brand, logo and colors for ${values.business.name}.`,
    'Check only the main problem module shows, and no other system appears.',
    'Check the mobile view at 390 px wide.',
    'Check every dollar figure says Sample or Estimate, and the estimate line is on screen.',
    'Record 60 to 90 seconds with your face on camera (Cap or OBS): proof, building it, current vs new, one sentence on the second problem, estimate only if sourced, soft close.',
    'Save the Loom link on the demo client page.',
    'Send it by hand. Nothing is sent by the portal.'
  ];
}
