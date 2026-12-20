import { Mastra } from '@mastra/core/mastra';
import { createTool } from '@mastra/core/tools';
import { registerApiRoute } from '@mastra/core/server';
import { MastraAuthBetterAuth } from '@mastra/auth-better-auth';
import { MastraJwtAuth } from '@mastra/auth';
import { z } from 'zod';
import { auth, ISSUER, PORT, RESOURCE } from './auth';

// AUTH_MODE=better-auth (the provider under test) or AUTH_MODE=jwt (the workaround).
const provider =
  process.env.AUTH_MODE === 'jwt'
    ? new MastraJwtAuth({ jwksUri: `${ISSUER}/jwks`, issuer: ISSUER })
    : new MastraAuthBetterAuth({ auth: auth as never });

const echo = createTool({
  id: 'echo',
  description: 'Echo text back',
  inputSchema: z.object({ text: z.string() }),
  execute: async ({ text }) => ({ text }),
});

const toBetterAuth = (c: any) => auth.handler(c.req.raw);

export const mastra = new Mastra({
  tools: { echo },
  server: {
    port: PORT,
    host: '127.0.0.1',
    auth: provider as never,
    apiRoutes: [
      registerApiRoute('/auth/*', { method: 'ALL', requiresAuth: false, handler: toBetterAuth }),
      registerApiRoute('/.well-known/oauth-authorization-server/auth', { method: 'GET', requiresAuth: false, handler: toBetterAuth }),
    ],
    mcp: {
      toolsets: ['tools'],
      oauth: { resource: RESOURCE, authorizationServers: [ISSUER] },
    },
  },
});
