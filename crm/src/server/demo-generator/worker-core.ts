import { readFile } from 'node:fs/promises';
import { runBrandCheck, screenshotHomepage, routeBrandCheck, type BrandCheck } from './brand-check';
import type { ClaudeRunner } from './claude-runner';
import { customValuesSchema } from './custom-values';
import { buildDemoOutputs, checkOutputs, type DemoOutputs } from './outputs';
import type { ProblemCard } from './problem-card';

// The work the T3 worker does for one claimed job. All outside effects come in through `deps`, so the
// whole flow runs in tests with a fake claude -p and a fake portal.

export type ClaimedJob = {
  job: { id: string; attempt: number };
  demo: {
    id: string;
    slug: string;
    businessName: string;
    websiteUrl: string;
    mainProblem: string;
    customValues: unknown;
    problemCard: unknown;
    buildBrief: string;
  };
};

export type PortalApi = (
  action: 'brand-check' | 'outputs' | 'limit' | 'fail' | 'heartbeat',
  body: Record<string, unknown>
) => Promise<{ ok: boolean; proceed?: boolean }>;

export type WorkerDeps = {
  api: PortalApi;
  /** null when claude -p is not available or not logged in on this machine. */
  claude: ClaudeRunner | null;
  screenshot: (url: string, dir: string) => Promise<{ desktop: string; mobile: string } | null>;
  readScreenshotDataUri: (path: string) => Promise<string | null>;
  workDir: string;
};

export const WORKER_GUARDRAILS = [
  'Guardrails for this job (follow every one):',
  '- Write outputs only for this one demo client. Never touch production data or any other business.',
  '- Never send, post, schedule, call or message anyone. Never submit a form.',
  '- Never touch Nora, Emily, the live Alex agent, or the Kynetic Restoration Demo.',
  '- Do not use an API key. Do not read or write secrets or .env files.',
  '- No named AI assistant or persona anywhere. Never invent numbers, stats, reviews or results.',
  '- Every dollar figure is labeled Sample or Estimate.'
].join('\n');

export function polishPrompt(brief: string, script: string): string {
  return [
    'You edit a 60 to 90 second, face-on-camera Loom script for a demo. Keep every beat and every fact.',
    'Make it sound natural and warm, first person, short sentences. Do not add numbers or claims that are not in the brief.',
    'Keep any sentence containing "estimate" as an estimate. Do not name an AI assistant.',
    WORKER_GUARDRAILS,
    '',
    '--- BRIEF ---',
    brief,
    '--- CURRENT SCRIPT ---',
    script,
    '--- END ---',
    'Reply with ONLY the improved script text.'
  ].join('\n');
}

export type JobResult = 'done' | 'paused_for_review' | 'waiting_for_reset' | 'failed';

export async function processJob(
  claimed: ClaimedJob,
  deps: WorkerDeps
): Promise<{ result: JobResult; log: string[] }> {
  const log: string[] = [];
  const jobId = claimed.job.id;
  try {
    const values = customValuesSchema.parse(claimed.demo.customValues);
    const card = claimed.demo.problemCard as ProblemCard;

    // 1. Automatic brand check.
    const shots = await deps.screenshot(claimed.demo.websiteUrl, deps.workDir);
    log.push(shots ? 'Screenshots taken.' : 'Screenshots not available.');
    const outcome = await runBrandCheck({
      values,
      screenshots: shots,
      run: deps.claude,
      cwd: deps.workDir
    });
    if (outcome.kind === 'limit') {
      await deps.api('limit', { jobId, resetAt: outcome.resetAt });
      return { result: 'waiting_for_reset', log: [...log, 'Usage limit during the brand check.'] };
    }
    const check: BrandCheck = outcome.check;
    log.push(`Brand check: ${check.confidence}. ${check.reason}`);
    const res = await deps.api('brand-check', {
      jobId,
      confidence: check.confidence,
      reason: check.reason
    });
    if (routeBrandCheck(check) === 'needs_brand_review' || res.proceed === false)
      return { result: 'paused_for_review', log: [...log, 'Paused for a brand review.'] };

    // 2. Build. The deterministic path always works; claude -p only polishes the Loom script.
    const currentShot = shots ? await deps.readScreenshotDataUri(shots.desktop) : null;
    let outputs: DemoOutputs = buildDemoOutputs({
      card,
      values,
      slug: claimed.demo.slug,
      currentSiteScreenshot: currentShot
    });
    if (deps.claude) {
      const polished = await deps.claude(
        polishPrompt(claimed.demo.buildBrief, outputs.loomScript),
        { cwd: deps.workDir, timeoutMs: 8 * 60_000 }
      );
      if (!polished.ok && polished.kind === 'usage_limit') {
        await deps.api('limit', { jobId, resetAt: polished.resetAt });
        return { result: 'waiting_for_reset', log: [...log, 'Usage limit during the build.'] };
      }
      if (polished.ok) {
        const candidate: DemoOutputs = {
          ...outputs,
          loomScript: polished.text.trim(),
          generatedBy: 'claude'
        };
        const problems = checkOutputs(candidate, values.business.owner_first_name);
        if (problems.length === 0 && candidate.loomScript.length > 200) {
          outputs = candidate;
          log.push('Loom script polished with claude -p.');
        } else
          log.push(
            `claude -p script rejected by the guardrails (${problems.join(' ') || 'too short'}). Kept the deterministic script.`
          );
      } else
        log.push(
          `claude -p build step failed: ${polished.message.slice(0, 200)}. Kept the deterministic build.`
        );
    } else log.push('claude -p not available: deterministic build only.');

    await deps.api('outputs', { jobId, outputs, log: log.join('\n') });
    return { result: 'done', log };
  } catch (e) {
    const message = e instanceof Error ? e.message : 'unknown error';
    await deps.api('fail', { jobId, error: message }).catch(() => undefined);
    return { result: 'failed', log: [...log, `Failed: ${message}`] };
  }
}

export const defaultDeps = (
  api: PortalApi,
  claude: ClaudeRunner | null,
  workDir: string
): WorkerDeps => ({
  api,
  claude,
  workDir,
  screenshot: (url, dir) => screenshotHomepage(url, dir),
  readScreenshotDataUri: async (path) => {
    try {
      const buf = await readFile(path);
      return buf.length > 450_000 ? null : `data:image/jpeg;base64,${buf.toString('base64')}`;
    } catch {
      return null;
    }
  }
});
