import { getDb, type Db } from '../db/client';
import { errorResponse, RateLimitedError } from '../errors';
import { consumeRateLimit, RATE_LIMITS } from '../security/rate-limit';
import { commandCenterEnabled } from './access';
import { AGENT_SCOPE, authenticateAgentToken, type AgentContext } from './agent-auth';

/**
 * Wraps an agent route under /api/command-center/*. Flag off: 404 and nothing else runs. Any
 * authentication failure is 401 with no detail. The handler gets the verified agent; the tenant comes
 * from the token row, never from the request. Rate limited per token after authentication.
 */
export function withAgentAuth<A extends unknown[]>(
  handler: (req: Request, agent: AgentContext, ...rest: A) => Promise<Response> | Response,
  opts: { db?: Db } = {}
) {
  return async (req: Request, ...rest: A): Promise<Response> => {
    if (!commandCenterEnabled())
      return Response.json(
        { error: 'not_found' },
        { status: 404, headers: { 'Cache-Control': 'no-store' } }
      );
    const db = opts.db ?? getDb();
    const agent = await authenticateAgentToken(req.headers.get('authorization'), {
      db,
      requiredScope: AGENT_SCOPE
    });
    if (!agent)
      return Response.json(
        { error: 'unauthorized' },
        { status: 401, headers: { 'WWW-Authenticate': 'Bearer', 'Cache-Control': 'no-store' } }
      );
    const rule = ['GET', 'HEAD'].includes(req.method)
      ? RATE_LIMITS.serviceRead
      : RATE_LIMITS.serviceWrite;
    const limit = await consumeRateLimit(db, rule, agent.tokenId);
    if (!limit.allowed) return errorResponse(new RateLimitedError(limit.retryAfterSeconds));
    return handler(req, agent, ...rest);
  };
}
