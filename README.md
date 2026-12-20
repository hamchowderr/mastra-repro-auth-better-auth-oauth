# Repro: `MastraAuthBetterAuth` rejects OAuth access tokens issued by Better Auth's MCP plugin

## Expected

With Better Auth's `mcp()` plugin (`@better-auth/mcp`) as the OAuth authorization server and `server.mcp.oauth.authorizationServers` pointing at it, an MCP client that completes the OAuth flow can call Mastra's built-in `/api/mcp` with the access token it received.

## Actual

`/api/mcp` returns `401 error="invalid_token"` for that access token when `server.auth` is `MastraAuthBetterAuth`. Called directly, `MastraAuthBetterAuth.authenticateToken()` returns `null` for it. The same token is accepted when `server.auth` is `MastraJwtAuth` pointed at Better Auth's JWKS. A Better Auth session token is accepted by `MastraAuthBetterAuth`.

## Steps

```bash
npm install
npm run repro
```

`npm run repro` runs `mastra build`, then:

1. Starts the server with `AUTH_MODE=better-auth` (`server.auth = new MastraAuthBetterAuth({ auth })`).
2. Runs the OAuth flow an MCP client runs: protected-resource metadata, authorization-server metadata, dynamic client registration (public client, redirect `https://claude.ai/api/mcp/auth_callback`), email sign-up, authorize with PKCE S256 and `resource`, consent, token exchange with `resource`.
3. Calls `POST /api/mcp` `tools/list` with the access token, then with the session token from sign-up.
4. Restarts the server with `AUTH_MODE=jwt` (`server.auth = new MastraJwtAuth({ jwksUri: '<origin>/auth/jwks', issuer: '<origin>/auth' })`), same database, and repeats step 3 with the same tokens.
5. Stops the server and calls `new MastraAuthBetterAuth({ auth }).authenticateToken(token, request)` directly with both tokens.

Output on @mastra/core 1.91.0, @mastra/auth-better-auth 1.1.13, @mastra/auth 1.2.2, @mastra/mcp 2.13.2, better-auth / @better-auth/mcp / @better-auth/oauth-provider 1.7.31, mastra 1.44.1, Node 24.16.0, npm 10.9.9, Windows 11:

```
> mastra build
> server 1 up on http://127.0.0.1:4799 with MastraAuthBetterAuth
  protected resource metadata -> authorization server http://127.0.0.1:4799/auth
  dynamic client registration -> client_id ffqILMqaArvbCngJPtflGqsgmUmBXhNn
  sign-up -> 200, session token WBvMlP... (32 chars)
  authorize (PKCE S256) -> consent accepted
  token -> 200, access token header {"typ":"at+jwt","alg":"EdDSA"}
  access token claims: iss=http://127.0.0.1:4799/auth aud=["http://127.0.0.1:4799/api/mcp","http://127.0.0.1:4799/auth/oauth2/userinfo"] sub=jtC1CkhVyvUPEw5crFJlgCdh3rkN2gTm azp=ffqILMqaArvbCngJPtflGqsgmUmBXhNn
> server 2 up on http://127.0.0.1:4799 with MastraJwtAuth({ jwksUri: 'http://127.0.0.1:4799/auth/jwks', issuer: 'http://127.0.0.1:4799/auth' })
> direct call, no server: new MastraAuthBetterAuth({ auth }).authenticateToken(token, request)
  OAuth access token -> null
  session token      -> user jtC1CkhVyvUPEw5crFJlgCdh3rkN2gTm

POST /api/mcp  tools/list  (Authorization: Bearer <token>)

provider             | token                                            | status | result
---------------------|--------------------------------------------------|--------|-------------------------------
MastraAuthBetterAuth | OAuth access token (JWT) from /auth/oauth2/token | 401    | error="invalid_token"
MastraAuthBetterAuth | Better Auth session token from sign-up           | 200    | tools: tool_echo
MastraJwtAuth        | same OAuth access token                          | 200    | tools: tool_echo
MastraJwtAuth        | same session token (not a JWT; 401 expected)     | 401    | error="invalid_token"

port 4799 free after run: true
```

The access token's `sub` is the same user the session token resolves to.

## Files

- `src/mastra/auth.ts`: Better Auth with the `jwt()` and `mcp()` plugins on a local SQLite file (`auth.db`, recreated on every run).
- `src/mastra/index.ts`: Mastra server with one tool, the Better Auth handler mounted at `/auth/*`, and `server.mcp.oauth` set. `AUTH_MODE` picks the provider.
- `repro.mjs`: the runner.

No API keys are needed and no LLM is called. The server listens on `127.0.0.1:4799` (falls back to 4798-4795 if busy) and is stopped at the end. Server output goes to `server-better-auth.log` and `server-jwt.log`.
