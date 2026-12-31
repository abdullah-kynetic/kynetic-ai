import { spawn } from 'node:child_process';

// The one place that runs `claude -p`. It uses the subscription login on this machine. It never uses an
// API key: the key variables are removed from the child's environment, and a run that would need one fails.

export type ClaudeResult =
  | { ok: true; text: string }
  | { ok: false; kind: 'usage_limit'; resetAt: string | null; message: string }
  | { ok: false; kind: 'error'; message: string };

export type ClaudeRunner = (
  prompt: string,
  opts?: { cwd?: string; timeoutMs?: number; allowRead?: boolean }
) => Promise<ClaudeResult>;

const LIMIT_RE =
  /(usage limit|limit reached|rate limit|hit your (?:usage |weekly |5-hour )?limit|you(?:'|’)ve hit your|out of (?:extra )?usage|quota)/i;

/** Reads the reset time out of a limit message, when it has one. Returns an ISO time or null. */
export function parseLimitReset(text: string, now: Date = new Date()): string | null {
  const epoch = /\|(\d{10})\b/.exec(text) ?? /reset[s]?[^0-9]{0,20}(\d{10})\b/i.exec(text);
  if (epoch) return new Date(Number(epoch[1]) * 1000).toISOString();
  const iso = /(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?(?:Z|[+-]\d{2}:?\d{2})?)/.exec(text);
  if (iso) {
    const d = new Date(
      iso[1].endsWith('Z') || /[+-]\d{2}:?\d{2}$/.test(iso[1]) ? iso[1] : `${iso[1]}Z`
    );
    if (!Number.isNaN(d.getTime()) && d.getTime() > now.getTime()) return d.toISOString();
  }
  return null;
}

export function classifyClaudeOutput(
  text: string,
  exitCode: number,
  now: Date = new Date()
): ClaudeResult {
  // Real limit notices are short. A long normal answer that mentions a limit is not one.
  if (LIMIT_RE.test(text) && (text.length < 600 || exitCode !== 0))
    return {
      ok: false,
      kind: 'usage_limit',
      resetAt: parseLimitReset(text, now),
      message: text.slice(0, 300)
    };
  if (exitCode !== 0)
    return {
      ok: false,
      kind: 'error',
      message: text.slice(0, 500) || `claude exited with ${exitCode}`
    };
  return { ok: true, text };
}

/** The environment passed to claude: no API key variables, ever. */
export function subscriptionEnv(
  env: Record<string, string | undefined>
): Record<string, string | undefined> {
  const out = { ...env };
  for (const k of [
    'ANTHROPIC_API_KEY',
    'ANTHROPIC_AUTH_TOKEN',
    'ANTHROPIC_BASE_URL',
    'CLAUDE_API_KEY'
  ])
    delete out[k];
  return out;
}

export const claudePrintRunner: ClaudeRunner = (prompt, opts = {}) =>
  new Promise((resolve) => {
    const args = [
      '-p',
      '--output-format',
      'text',
      '--permission-mode',
      'default',
      ...(opts.allowRead ? ['--allowedTools', 'Read'] : ['--allowedTools', ''])
    ];
    const child = spawn('claude', args, {
      cwd: opts.cwd,
      env: subscriptionEnv(process.env) as NodeJS.ProcessEnv,
      stdio: ['pipe', 'pipe', 'pipe']
    });
    let out = '';
    let err = '';
    const timer = setTimeout(() => child.kill('SIGTERM'), opts.timeoutMs ?? 10 * 60_000);
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.on('error', (e) => {
      clearTimeout(timer);
      resolve({ ok: false, kind: 'error', message: `claude could not start: ${e.message}` });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve(classifyClaudeOutput(`${out}\n${err}`.trim() || '', code ?? 1));
    });
    child.stdin.end(prompt);
  });
