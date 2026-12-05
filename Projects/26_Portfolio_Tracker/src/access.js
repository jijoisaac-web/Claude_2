// Verifies the Cloudflare Access JWT on every /api request, so the data is protected even if
// someone reaches the Worker by a route Access doesn't cover (e.g. *.workers.dev).

let certCache = null; // { keys, exp }

export class AuthError extends Error {}

function b64urlToBytes(s) {
  s = s.replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
const decodeJson = (part) => JSON.parse(new TextDecoder().decode(b64urlToBytes(part)));

async function getCerts(teamDomain) {
  if (certCache && certCache.exp > Date.now()) return certCache.keys;
  const res = await fetch(`https://${teamDomain}/cdn-cgi/access/certs`);
  if (!res.ok) throw new AuthError(`Could not fetch Access certs (${res.status})`);
  const { keys } = await res.json();
  certCache = { keys, exp: Date.now() + 3600_000 };
  return keys;
}

function getToken(request) {
  const h = request.headers.get('cf-access-jwt-assertion');
  if (h) return h;
  const cookie = request.headers.get('cookie') || '';
  const m = cookie.match(/(?:^|;\s*)CF_Authorization=([^;]+)/);
  return m ? m[1] : null;
}

const isLocalHost = (url) => ['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname);

export async function verifyAccess(request, env) {
  // Local development only: the bypass is ignored on any non-local hostname.
  if (env.DEV_BYPASS_AUTH === 'true' && isLocalHost(request.url)) return { email: 'local-dev' };

  const team = env.ACCESS_TEAM_DOMAIN;
  const aud = env.ACCESS_AUD;
  if (!team || !aud) throw new AuthError('Cloudflare Access is not configured (ACCESS_TEAM_DOMAIN / ACCESS_AUD)');

  const token = getToken(request);
  if (!token) throw new AuthError('Missing Access token');
  const [h, p, s] = token.split('.');
  if (!h || !p || !s) throw new AuthError('Malformed token');

  const header = decodeJson(h);
  const payload = decodeJson(p);
  const jwk = (await getCerts(team)).find((k) => k.kid === header.kid);
  if (!jwk) throw new AuthError('Unknown signing key');

  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const ok = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    key,
    b64urlToBytes(s),
    new TextEncoder().encode(`${h}.${p}`),
  );
  if (!ok) throw new AuthError('Bad signature');

  const now = Math.floor(Date.now() / 1000);
  const auds = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (!auds.includes(aud)) throw new AuthError('Wrong audience');
  if (payload.iss !== `https://${team}`) throw new AuthError('Wrong issuer');
  if (!payload.exp || payload.exp < now) throw new AuthError('Token expired');

  if (env.ALLOWED_EMAILS) {
    const allowed = env.ALLOWED_EMAILS.split(',').map((e) => e.trim().toLowerCase());
    if (!allowed.includes(String(payload.email || '').toLowerCase())) throw new AuthError('Email not allowed');
  }
  return { email: payload.email };
}
