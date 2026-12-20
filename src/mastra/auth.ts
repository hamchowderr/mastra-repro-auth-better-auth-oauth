// Better Auth with its MCP (OAuth 2.1 provider) plugin, on a local SQLite file.
import { betterAuth } from 'better-auth';
import { getMigrations } from 'better-auth/db/migration';
import { jwt } from 'better-auth/plugins';
import { mcp } from '@better-auth/mcp';
import { createClient } from '@libsql/client';
import { LibsqlDialect } from '@libsql/kysely-libsql';

export const PORT = Number(process.env.PORT ?? 4799);
export const ORIGIN = `http://127.0.0.1:${PORT}`;
export const ISSUER = `${ORIGIN}/auth`;
export const RESOURCE = `${ORIGIN}/api/mcp`;

const options = {
  secret: 'repro-only-secret-0123456789abcdef0123456789abcdef',
  baseURL: ORIGIN,
  basePath: '/auth',
  database: { dialect: new LibsqlDialect({ client: createClient({ url: 'file:./auth.db' }) as never }), type: 'sqlite' as const },
  emailAndPassword: { enabled: true },
  plugins: [
    jwt(),
    mcp({
      resource: RESOURCE,
      loginPage: '/login',
      consentPage: '/consent',
      allowDynamicClientRegistration: true,
      allowUnauthenticatedClientRegistration: true,
    }),
  ],
};

await (await getMigrations(options as never)).runMigrations();
export const auth = betterAuth(options);
