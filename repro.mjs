// One command: build, run the OAuth flow against Better Auth's MCP plugin, and call
// Mastra's built-in /api/mcp with the issued tokens under two auth providers.
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';

const isFree = (port) => new Promise((ok) => {
  const s = net.createServer().once('error', () => ok(false)).once('listening', () => s.close(() => ok(true)));
  s.listen(port, '127.0.0.1');
});
let PORT;
for (const p of [4799, 4798, 4797, 4796, 4795]) if (await isFree(p)) { PORT = p; break; }
if (!PORT) throw new Error('ports 4795-4799 are all in use');
process.env.PORT = String(PORT);
const O = `http://127.0.0.1:${PORT}`;
const MCP = `${O}/api/mcp`;
const REDIRECT = 'https://claude.ai/api/mcp/auth_callback';
const b64u = (b) => Buffer.from(b).toString('base64url');
const log = (...a) => console.log(...a);

for (const f of ['auth.db', 'auth.db-journal', 'auth.db-wal', 'auth.db-shm']) fs.rmSync(f, { force: true });

log('> mastra build');
const build = spawnSync('npx mastra build', { stdio: ['ignore', 'pipe', 'pipe'], shell: true, encoding: 'utf8' });
if (build.status !== 0) { console.error(build.stdout, build.stderr); process.exit(1); }

let server;
async function start(mode) {
  const out = fs.openSync(`server-${mode}.log`, 'w');
  server = spawn(process.execPath, ['.mastra/output/index.mjs'], { env: { ...process.env, AUTH_MODE: mode, PORT: String(PORT) }, stdio: ['ignore', out, out] });
  for (let i = 0; i < 120; i++) {
    try { const r = await fetch(`${O}/.well-known/oauth-protected-resource/api/mcp`); if (r.ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`server (${mode}) did not start; see server-${mode}.log`);
}
async function stop() {
  if (!server) return;
  const done = new Promise((r) => server.once('exit', r));
  server.kill(); await done; server = undefined;
}

const toolsList = async (token) => {
  const r = await fetch(MCP, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream',
    'mcp-protocol-version': '2025-06-18', authorization: `Bearer ${token}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) });
  const body = await r.text();
  const tools = [...body.matchAll(/"name":"([^"]+)"/g)].map((m) => m[1]).filter((n) => n.startsWith('tool_'));
  return { status: r.status, note: r.ok ? `tools: ${tools.join(', ') || '(none)'}` : (r.headers.get('www-authenticate')?.match(/error="[^"]+"/)?.[0] ?? body.slice(0, 80)) };
};

const rows = [];
try {
  // ---- Server 1: MastraAuthBetterAuth
  await start('better-auth');
  log(`> server 1 up on ${O} with MastraAuthBetterAuth`);

  const prm = await (await fetch(`${O}/.well-known/oauth-protected-resource/api/mcp`)).json();
  const issuer = prm.authorization_servers[0];
  const asm = await (await fetch(`${new URL(issuer).origin}/.well-known/oauth-authorization-server${new URL(issuer).pathname}`)).json();
  log(`  protected resource metadata -> authorization server ${issuer}`);

  const reg = await (await fetch(asm.registration_endpoint, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ client_name: 'repro client', redirect_uris: [REDIRECT], token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'] }) })).json();
  log(`  dynamic client registration -> client_id ${reg.client_id}`);

  const su = await fetch(`${O}/auth/sign-up/email`, { method: 'POST', headers: { 'content-type': 'application/json', origin: O },
    body: JSON.stringify({ email: `user-${Date.now()}@example.test`, password: crypto.randomBytes(12).toString('base64url'), name: 'Repro User' }) });
  const cookie = su.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  const sessionToken = (await su.json()).token;
  log(`  sign-up -> ${su.status}, session token ${sessionToken.slice(0, 6)}... (${sessionToken.length} chars)`);

  const verifier = b64u(crypto.randomBytes(32));
  const challenge = b64u(crypto.createHash('sha256').update(verifier).digest());
  const q = new URLSearchParams({ response_type: 'code', client_id: reg.client_id, redirect_uri: REDIRECT, code_challenge: challenge,
    code_challenge_method: 'S256', scope: 'openid profile email offline_access', state: 's1', resource: MCP });
  const az = await fetch(`${asm.authorization_endpoint}?${q}`, { headers: { cookie }, redirect: 'manual' });
  let loc = az.headers.get('location') ?? (await az.json()).url;
  if (new URL(loc, O).pathname === '/consent') {
    const c = await (await fetch(`${O}/auth/oauth2/consent`, { method: 'POST', headers: { 'content-type': 'application/json', cookie, origin: O },
      body: JSON.stringify({ accept: true, oauth_query: new URL(loc, O).search.slice(1) }) })).json();
    loc = c.url;
    log('  authorize (PKCE S256) -> consent accepted');
  }
  const code = new URL(loc, O).searchParams.get('code');
  const tr = await fetch(asm.token_endpoint, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: REDIRECT, client_id: reg.client_id, code_verifier: verifier, resource: MCP }) });
  const tok = await tr.json();
  const at = tok.access_token;
  const [h, p] = at.split('.').slice(0, 2).map((s) => JSON.parse(Buffer.from(s, 'base64url').toString()));
  log(`  token -> ${tr.status}, access token header ${JSON.stringify({ typ: h.typ, alg: h.alg })}`);
  log(`  access token claims: iss=${p.iss} aud=${JSON.stringify(p.aud)} sub=${p.sub} azp=${p.azp}`);

  let r = await toolsList(at);
  rows.push(['MastraAuthBetterAuth', 'OAuth access token (JWT) from /auth/oauth2/token', r.status, r.note]);
  r = await toolsList(sessionToken);
  rows.push(['MastraAuthBetterAuth', 'Better Auth session token from sign-up', r.status, r.note]);
  await stop();

  // ---- Server 2: MastraJwtAuth on Better Auth's JWKS, same database, same tokens
  await start('jwt');
  log(`> server 2 up on ${O} with MastraJwtAuth({ jwksUri: '${O}/auth/jwks', issuer: '${O}/auth' })`);
  r = await toolsList(at);
  rows.push(['MastraJwtAuth', 'same OAuth access token', r.status, r.note]);
  r = await toolsList(sessionToken);
  rows.push(['MastraJwtAuth', 'same session token (not a JWT; 401 expected)', r.status, r.note]);
  await stop();

  // ---- No server: call the provider directly
  const { auth } = await import('./src/mastra/auth.ts');
  const { MastraAuthBetterAuth } = await import('@mastra/auth-better-auth');
  const provider = new MastraAuthBetterAuth({ auth });
  const req = (t) => new Request(MCP, { headers: { authorization: `Bearer ${t}` } });
  const direct = {
    access: await provider.authenticateToken(at, req(at)),
    session: await provider.authenticateToken(sessionToken, req(sessionToken)),
  };
  log('> direct call, no server: new MastraAuthBetterAuth({ auth }).authenticateToken(token, request)');
  log(`  OAuth access token -> ${direct.access ? `user ${direct.access.user.id}` : 'null'}`);
  log(`  session token      -> ${direct.session ? `user ${direct.session.user.id}` : 'null'}`);
} finally {
  await stop();
}

log('\nPOST /api/mcp  tools/list  (Authorization: Bearer <token>)\n');
const w = [20, 48, 6];
log(['provider'.padEnd(w[0]), 'token'.padEnd(w[1]), 'status'.padEnd(w[2]), 'result'].join(' | '));
log(['-'.repeat(w[0]), '-'.repeat(w[1]), '-'.repeat(w[2]), '-'.repeat(30)].join('-|-'));
for (const [a, b, c, d] of rows) log([a.padEnd(w[0]), b.padEnd(w[1]), String(c).padEnd(w[2]), d].join(' | '));
log(`\nport ${PORT} free after run: ${await isFree(PORT)}`);
