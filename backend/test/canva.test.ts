import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { CanvaConfig, CanvaError, accessToken, authorizeUrl, canvaConfigured, canvaRemoveBackground, resetCanvaTokens } from '../src/analysis/canva';

const cfg = (o: Partial<CanvaConfig> = {}): CanvaConfig => ({ timeoutMs: 5000, pollMs: 1, ...o });
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

beforeEach(() => resetCanvaTokens());

/** Faux serveur Canva : import (1 interrogation), transformation (1 interrogation), téléchargement. */
function fakeCanva(opts: { failTransform?: string; expired?: boolean } = {}) {
  const calls: Array<{ url: string; method: string; auth?: string; headers: Record<string, string>; body?: unknown }> = [];
  let refreshed = 0;
  const f = (async (input: string | URL, init: RequestInit = {}) => {
    const url = String(input);
    const headers = (init.headers ?? {}) as Record<string, string>;
    calls.push({ url, method: init.method ?? 'GET', auth: headers.Authorization, headers, body: init.body });
    if (url.endsWith('/oauth/token')) {
      refreshed++;
      return json({ access_token: `acc${refreshed}`, refresh_token: `ref${refreshed}`, expires_in: 14400 });
    }
    if (opts.expired && headers.Authorization === 'Bearer old') return json({ code: 'invalid_access_token' }, 401);
    if (url.endsWith('/asset-uploads')) return json({ job: { id: 'up1', status: 'in_progress' } });
    if (url.endsWith('/asset-uploads/up1')) return json({ job: { id: 'up1', status: 'success', asset: { id: 'A1' } } });
    if (url.endsWith('/image-transformations')) return json({ job: { id: 'tr1', status: 'in_progress' } });
    if (url.endsWith('/image-transformations/tr1'))
      return opts.failTransform
        ? json({ job: { status: 'failed', error: { code: opts.failTransform, message: 'x' } } })
        : json({ job: { status: 'success', result: { asset: { id: 'A2' }, url: 'https://cdn.canva.test/out.png' } } });
    if (url === 'https://cdn.canva.test/out.png') return new Response(new Uint8Array([137, 80, 78, 71]));
    return json({ code: 'not_found' }, 404);
  }) as typeof fetch;
  return { f, calls, refreshes: () => refreshed };
}

test('Canva : import, background_removal, téléchargement du PNG', async () => {
  const { f, calls } = fakeCanva();
  const png = await canvaRemoveBackground(Buffer.from([1, 2, 3]), 'cle', cfg({ accessToken: 'tok' }), f);
  assert.deepEqual([...png], [137, 80, 78, 71]);
  const up = calls[0];
  assert.equal(up.method, 'POST');
  assert.equal(up.headers['Content-Type'], 'application/octet-stream');
  assert.equal(JSON.parse(up.headers['Asset-Upload-Metadata']).name_base64, Buffer.from('cle').toString('base64'));
  const tr = calls.find((c) => c.url.endsWith('/image-transformations'))!;
  const body = JSON.parse(String(tr.body));
  assert.equal(body.asset_id, 'A1');
  assert.deepEqual(body.transformations, [{ type: 'background_removal' }]);
  assert.ok(calls.filter((c) => c.url.includes('api.canva.com')).every((c) => c.auth === 'Bearer tok'));
  assert.equal(calls.at(-1)!.auth, undefined); // URL signée : pas de jeton envoyé au CDN
});

test('Canva : échec de la transformation remonté (no_foreground_found)', async () => {
  const { f } = fakeCanva({ failTransform: 'no_foreground_found' });
  await assert.rejects(canvaRemoveBackground(Buffer.from([1]), 'cle', cfg({ accessToken: 'tok' }), f), (e: CanvaError) => e.code === 'no_foreground_found');
});

test('Canva : jeton renouvelé par refresh token (rotation gardée en mémoire)', async () => {
  const { f, calls, refreshes } = fakeCanva();
  const c = cfg({ refreshToken: 'r0', clientId: 'id', clientSecret: 'sec' });
  assert.equal(await accessToken(c, f), 'acc1');
  assert.equal(await accessToken(c, f), 'acc1'); // encore valide : pas de nouvel appel
  assert.equal(refreshes(), 1);
  const tok = calls[0];
  assert.equal(tok.auth, 'Basic ' + Buffer.from('id:sec').toString('base64'));
  assert.match(String(tok.body), /grant_type=refresh_token&refresh_token=r0/);
  assert.equal(await accessToken(c, f, true), 'acc2');
  assert.match(String(calls[1].body), /refresh_token=ref1/); // nouveau refresh token utilisé
});

test('Canva : 401 → un renouvellement puis nouvelle tentative', async () => {
  const { f, refreshes } = fakeCanva({ expired: true });
  const png = await canvaRemoveBackground(Buffer.from([1]), 'cle', cfg({ accessToken: 'old', refreshToken: 'r0', clientId: 'id', clientSecret: 's' }), f);
  assert.equal(png.length, 4);
  assert.equal(refreshes(), 1);
});

test('Canva : configuration et adresse d\'autorisation PKCE', () => {
  assert.equal(canvaConfigured(cfg()), false);
  assert.equal(canvaConfigured(cfg({ refreshToken: 'r' })), false);
  assert.equal(canvaConfigured(cfg({ refreshToken: 'r', clientId: 'i', clientSecret: 's' })), true);
  const u = new URL(authorizeUrl('https://app.test/api/canva/callback', cfg({ clientId: 'OC-1' })));
  assert.equal(u.origin + u.pathname, 'https://www.canva.com/api/oauth/authorize');
  assert.equal(u.searchParams.get('code_challenge_method'), 's256');
  assert.equal(u.searchParams.get('scope'), 'asset:read asset:write');
  assert.ok(u.searchParams.get('state') && u.searchParams.get('code_challenge'));
});
