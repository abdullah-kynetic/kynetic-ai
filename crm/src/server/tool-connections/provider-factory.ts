import type { ToolProvider } from './provider';
import { StubToolProvider } from './stub-provider';

let stub: StubToolProvider | undefined;

/**
 * The provider the portal routes use. Only the stub exists until Abdullah supplies the Composio key
 * and approves the first client (SPEC-COMP section 17); the real adapter is added behind this function.
 */
export function getToolProvider(): ToolProvider {
  return (stub ??= new StubToolProvider());
}
