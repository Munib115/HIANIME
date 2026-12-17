import {
  parseSafeUpstreamUrl,
  inferStreamReferer,
  buildStreamHeaders,
  buildCandidateUrls,
  corsHeaders,
  fetchWithHedge,
  rewriteHlsPlaylist,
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
    return new Response('Invalid HLS URL', { status: 400, headers: corsHeaders() });
  }

  const effRef = inferStreamReferer(parsed, rawRef);
  const headers = buildStreamHeaders(parsed, effRef);
  const candidates = buildCandidateUrls(parsed.href, parsed);

  try {
    const { res: upstream } = await fetchWithHedge(candidates, headers, {
      hedgeMs: 1200,
      timeoutMs: 6500,
      acceptOk: (s) => s === 200,
    });
    const rawText = await upstream.text();
    const rewritten = rewriteHlsPlaylist(rawText, parsed.href, effRef);

    return new Response(rewritten, {
      status: 200,
      headers: corsHeaders({
        'Content-Type': 'application/vnd.apple.mpegurl',
        'Cache-Control': 'public, max-age=180, s-maxage=300',
        'CDN-Cache-Control': 'public, max-age=300',
      }),
    });
  } catch {
    return new Response('HLS proxy error', {
      status: 502,
      headers: corsHeaders({ 'Cache-Control': 'no-store' }),
    });
  }
}
