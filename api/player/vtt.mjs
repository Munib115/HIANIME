import {
  parseSafeUpstreamUrl,
  buildStreamHeaders,
  buildCandidateUrls,
  corsHeaders,
  fetchWithHedge,
} from './_shared.mjs';

export const config = {
  runtime: 'edge',
};

export default async function handler(request) {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders() });
  }

  const reqUrl = new URL(request.url);
  const rawTarget = reqUrl.searchParams.get('url') || '';
  const rawRef = reqUrl.searchParams.get('ref') || '';
  const parsed = parseSafeUpstreamUrl(rawTarget);
  if (!parsed) {
    return new Response('Invalid VTT URL', { status: 400, headers: corsHeaders() });
  }

  const headers = buildStreamHeaders(parsed, rawRef);
  const candidates = buildCandidateUrls(parsed.href, parsed);

  try {
    const { res: upstream } = await fetchWithHedge(candidates, headers, {
      hedgeMs: 1200,
      timeoutMs: 7500,
      acceptOk: (s) => s === 200,
    });
    return new Response(upstream.body, {
      status: 200,
      headers: corsHeaders({
        'Content-Type': 'text/vtt; charset=utf-8',
        'Cache-Control': 'public, max-age=86400, s-maxage=86400',
        'CDN-Cache-Control': 'public, max-age=86400',
      }),
    });
  } catch {
    return new Response('Subtitle proxy error', {
      status: 502,
      headers: corsHeaders({ 'Cache-Control': 'no-store' }),
    });
  }
}
