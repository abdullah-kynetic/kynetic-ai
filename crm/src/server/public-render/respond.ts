import { publicHeaders, type Shell, type SurfaceHeaderKind } from '@/lib/public-surface/html';

/** An HTML response with the SPEC-5-07 headers for its surface. */
export function htmlResponse(
  shell: Shell,
  kind: SurfaceHeaderKind,
  init: {
    status?: number;
    cache?: string;
    imgOrigin?: string;
    frameAncestors?: string;
  } = {}
): Response {
  return new Response(shell.html, {
    status: init.status ?? 200,
    headers: publicHeaders(kind, {
      cssHash: shell.cssHash,
      cache: init.cache,
      imgOrigin: init.imgOrigin,
      frameAncestors: init.frameAncestors
    })
  });
}
