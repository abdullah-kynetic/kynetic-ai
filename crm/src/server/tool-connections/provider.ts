// ToolProvider: the only seam to Composio (SPEC-COMP section 9). The MCP session headers carry our
// API key, so they live inside a provider implementation and are never part of this interface.
export type ToolkitStatus = 'pending' | 'active' | 'needs_reconnect' | 'revoked';

export type ProviderErrorKind = 'auth' | 'rate' | 'down';

export class ProviderError extends Error {
  readonly kind: ProviderErrorKind;
  constructor(kind: ProviderErrorKind, message = `tool provider ${kind}`) {
    super(message);
    this.name = 'ProviderError';
    this.kind = kind;
  }
}

/** An opaque server-side handle. It exposes calls only, never headers or URLs. */
export interface ToolSession {
  callTool(toolSlug: string, input: Record<string, unknown>): Promise<unknown>;
}

export interface ToolProvider {
  startConnection(args: {
    composioUserId: string;
    toolkit: string;
    callbackUrl: string;
  }): Promise<{ connectUrl: string; connectedAccountId?: string }>;
  getStatus(args: { composioUserId: string; toolkit: string }): Promise<ToolkitStatus>;
  revoke(args: { composioUserId: string; toolkit: string }): Promise<void>;
  /** Only the listed tools can be called through the returned session. */
  createSession(args: {
    composioUserId: string;
    allowedTools: readonly string[];
  }): Promise<ToolSession>;
}

export const PROVIDER_TIMEOUT_MS = 15_000;
