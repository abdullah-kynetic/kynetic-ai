import { ProviderError, type ToolProvider, type ToolSession, type ToolkitStatus } from './provider';

/**
 * In-memory fake used by tests and PROVIDER_MODE=stub. It makes no network calls and holds no key.
 * `fail` simulates an outage; `calls` and `revoked` let tests assert what was reached.
 */
export class StubToolProvider implements ToolProvider {
  fail: 'auth' | 'rate' | 'down' | null = null;
  readonly sessions: { composioUserId: string; allowedTools: readonly string[] }[] = [];
  readonly calls: { composioUserId: string; toolSlug: string; input: Record<string, unknown> }[] =
    [];
  readonly revoked: { composioUserId: string; toolkit: string }[] = [];
  result: unknown = { ok: true };
  status: ToolkitStatus = 'active';

  private check(): void {
    if (this.fail) throw new ProviderError(this.fail);
  }

  async startConnection(args: { composioUserId: string; toolkit: string; callbackUrl: string }) {
    this.check();
    return {
      connectUrl: `https://connect.stub.invalid/${args.toolkit}`,
      connectedAccountId: `ca_stub_${args.toolkit}`
    };
  }

  async getStatus(): Promise<ToolkitStatus> {
    this.check();
    return this.status;
  }

  async revoke(args: { composioUserId: string; toolkit: string }): Promise<void> {
    this.check();
    this.revoked.push(args);
  }

  async createSession(args: {
    composioUserId: string;
    allowedTools: readonly string[];
  }): Promise<ToolSession> {
    this.check();
    this.sessions.push(args);
    return {
      callTool: async (toolSlug, input) => {
        this.check();
        if (!args.allowedTools.includes(toolSlug)) throw new ProviderError('auth', 'not allowed');
        this.calls.push({ composioUserId: args.composioUserId, toolSlug, input });
        return this.result;
      }
    };
  }
}
