import { NextResponse, type NextRequest } from 'next/server';
import { getEnv } from '@/server/env';
import { errorBody } from '@/server/errors';
import { newNonce, securityHeaders } from '@/server/security/headers';
import { getVerifiedSessionUser } from '@/server/auth';
import { decideAdminAccess } from '@/server/admin/guard';
import { resolveViewAs, VIEW_AS_COOKIE } from '@/server/impersonation';
import { isOriginAllowed } from '@/server/security/origin';
import { isHtmlNavigation, safeNextPath } from '@/lib/return-path';
import { resolveHost } from '@/server/hosts/service';
import {
  CUSTOM_HOST_NOT_FOUND_BODY,
  decideCustomHost,
  hostOnly,
  isPortalHost
} from '@/server/hosts/routing';

// Runs before every page and API request: Origin check for state-changing requests (server
// actions are POSTs to their page), then CSP nonce and security headers (SECURITY 2.1, 5.2).
export async function proxy(request: NextRequest) {
  const isDev = process.env.NODE_ENV === 'development';
  const nonce = newNonce();
  const headers = securityHeaders(nonce, isDev);

  // SPEC-7-05: a client's own hostname. With the flag off nothing changes for any host.
  const env = getEnv();
  const hostname = hostOnly(request.headers.get('host') ?? request.nextUrl.host);
  if (env.CUSTOM_DOMAINS_ENABLED && !isPortalHost(hostname, env.APP_BASE_URL)) {
    return customHostResponse(request, hostname, nonce, headers);
  }

  const allowed = isOriginAllowed({
    method: request.method,
    pathname: request.nextUrl.pathname,
    origin: request.headers.get('origin'),
    appOrigin: new URL(env.APP_BASE_URL).origin
  });
  if (!allowed) {
    return NextResponse.json(errorBody('FORBIDDEN', 'Request origin not allowed.'), {
      status: 403,
      headers: { ...headers, 'Cache-Control': 'no-store' }
    });
  }

  const path = request.nextUrl.pathname;
  const adminPage = path === '/admin' || path.startsWith('/admin/');
  const adminApi = path === '/api/admin' || path.startsWith('/api/admin/');
  if (adminPage || adminApi) {
    const access = await decideAdminAccess(request.headers);
    if (access.kind !== 'ok') {
      const document = adminPage && isHtmlNavigation(navigationOf(request));
      if (document && (access.kind === 'sign_in' || access.kind === 'second_factor')) {
        const next = safeNextPath(`${path}${request.nextUrl.search}`);
        const dest = new URL(access.kind === 'sign_in' ? '/sign-in' : '/staff/2fa', request.url);
        if (next) dest.searchParams.set('next', next);
        return withSecurityHeaders(NextResponse.redirect(dest, 307), headers);
      }
      const code = access.kind === 'sign_in' ? 'UNAUTHENTICATED' : 'FORBIDDEN';
      return NextResponse.json(errorBody(code), {
        status: access.kind === 'sign_in' ? 401 : 403,
        headers: { ...headers, 'Cache-Control': 'no-store' }
      });
    }
  }

  if (path === '/dashboard' || path.startsWith('/dashboard/')) {
    const user = await getVerifiedSessionUser(request.headers);
    if (!user) return NextResponse.redirect(new URL('/sign-in', request.url), 307);
    if (user.twoFactor === 'enrol' || user.twoFactor === 'challenge') {
      return NextResponse.redirect(new URL('/staff/2fa', request.url), 307);
    }
  }

  // View as client is strictly read-only (SECURITY 2.6, no write mode). While a session is live, every
  // write request from that browser is refused here, before any route or server action runs. The
  // database refuses writes too (READ ONLY transaction and row-level security) as a backstop.
  const viewAsCookie = request.cookies.get(VIEW_AS_COOKIE)?.value;
  if (
    viewAsCookie &&
    !['GET', 'HEAD', 'OPTIONS'].includes(request.method) &&
    !path.startsWith('/api/auth/')
  ) {
    const user = await getVerifiedSessionUser(request.headers);
    if (user?.kyneticRole) {
      const state = await resolveViewAs({ user, cookie: viewAsCookie, touch: false });
      if (state.kind === 'active') {
        return NextResponse.json(
          errorBody(
            'FORBIDDEN',
            'Viewing only. This session is read-only. Exit View as client to make changes.'
          ),
          { status: 403, headers: { ...headers, 'Cache-Control': 'no-store' } }
        );
      }
    }
  }

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('x-nonce', nonce);
  requestHeaders.set('x-pathname', path);
  requestHeaders.set('Content-Security-Policy', headers['Content-Security-Policy']);

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  // Public surfaces (/s, /p, /f) are script-free and set their own stricter headers (SPEC-5-07).
  if (/^\/(s|p|f)\//.test(path)) return response;
  for (const [name, value] of Object.entries(headers)) response.headers.set(name, value);
  return response;
}

/**
 * SPEC-7-05 section 5 (a) to (f). Unknown, pending and removed names, and every path outside the
 * tenant's public pages, get the same bare 404. A served request carries no cookie in or out, and a
 * post must come from the host's own https origin.
 */
async function customHostResponse(
  request: NextRequest,
  hostname: string,
  nonce: string,
  headers: Record<string, string>
): Promise<NextResponse> {
  const notFound = () =>
    withSecurityHeaders(
      new NextResponse(CUSTOM_HOST_NOT_FOUND_BODY, {
        status: 404,
        headers: { 'Content-Type': 'text/plain; charset=utf-8' }
      }),
      headers
    );
  const decision = decideCustomHost(hostname, request.nextUrl, await resolveHost(hostname));
  if (decision.kind === 'not_found') return notFound();
  if (decision.kind === 'redirect')
    return withSecurityHeaders(NextResponse.redirect(decision.location, 308), headers);
  const path = request.nextUrl.pathname;
  const allowed = isOriginAllowed({
    method: request.method,
    pathname: path,
    origin: request.headers.get('origin'),
    appOrigin: decision.origin
  });
  if (!allowed) {
    return NextResponse.json(errorBody('FORBIDDEN', 'Request origin not allowed.'), {
      status: 403,
      headers: { ...headers, 'Cache-Control': 'no-store' }
    });
  }
  const requestHeaders = new Headers(request.headers);
  requestHeaders.delete('cookie'); // no session or view-as cookie is read on a custom host
  requestHeaders.set('x-nonce', nonce);
  requestHeaders.set('x-pathname', decision.rewriteTo ?? path);
  requestHeaders.set('Content-Security-Policy', headers['Content-Security-Policy']);
  const target = decision.rewriteTo ?? path;
  const response = decision.rewriteTo
    ? NextResponse.rewrite(new URL(`${decision.rewriteTo}${request.nextUrl.search}`, request.url), {
        request: { headers: requestHeaders }
      })
    : NextResponse.next({ request: { headers: requestHeaders } });
  if (!/^\/(s|p|f)\//.test(target))
    for (const [name, value] of Object.entries(headers)) response.headers.set(name, value);
  response.headers.delete('set-cookie');
  return response;
}

function navigationOf(request: NextRequest) {
  return {
    method: request.method,
    accept: request.headers.get('accept'),
    fetchDest: request.headers.get('sec-fetch-dest')
  };
}

function withSecurityHeaders(response: NextResponse, headers: Record<string, string>) {
  for (const [name, value] of Object.entries(headers)) response.headers.set(name, value);
  response.headers.set('Cache-Control', 'no-store');
  return response;
}

export const config = {
  matcher: [
    {
      source: '/((?!_next/static|_next/image|favicon.ico|robots.txt).*)'
    }
  ]
};
