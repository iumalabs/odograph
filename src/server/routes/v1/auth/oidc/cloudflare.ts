import { Hono } from "hono";
import { consumeOidcState, createOidcState } from "../../../../db/repository";
import {
  buildCloudflareAuthorizationUrl,
  buildCloudflareConfig,
  completeCloudflareLink,
  completeCloudflareSignIn,
  exchangeCodeForTokens,
  getCloudflareJwks,
} from "../../../../auth/oidc/cloudflare";
import { cloudflareCredentials } from "../../../../auth/oidc/credentials";
import { rateLimitByIp, rateLimitBySession } from "../../../../auth/rate-limit";
import { tenantContext } from "../../../../middleware/tenant-context";
import type { AppEnv } from "../../../../types";

export const cloudflareOidcAuth = new Hono<AppEnv>();

function redirectUriFor(requestUrl: string): string {
  return new URL("/api/v1/auth/oidc/cloudflare/callback", requestUrl).toString();
}

// A manually-built Response, not Response.redirect() — that static factory produces a Response
// whose headers are spec-marked immutable, which throws when the security-headers middleware
// (index.ts) tries to attach its headers to it after the fact (issue #286 regression).
function errorRedirect(requestUrl: string): Response {
  return new Response(null, {
    status: 302,
    headers: { Location: new URL("/?oidc=error&provider=cloudflare", requestUrl).toString() },
  });
}

// The write-path step (creates an oidc_states row) — rate-limited like Google's /start.
cloudflareOidcAuth.get("/start", rateLimitByIp, async (c) => {
  const credentials = cloudflareCredentials(c.env);
  if (!credentials) return errorRedirect(c.req.url);
  const config = buildCloudflareConfig(credentials.teamDomain, credentials.clientId);
  const { state, codeVerifier } = await createOidcState(c.env.DB);
  const authorizationUrl = await buildCloudflareAuthorizationUrl(config, {
    clientId: credentials.clientId,
    redirectUri: redirectUriFor(c.req.url),
    state,
    codeVerifier,
  });
  return c.redirect(authorizationUrl);
});

// Account linking (specs/005) — requires an already-authenticated session (FR-002/D-004); there is
// no unauthenticated variant of this route, unlike /start.
cloudflareOidcAuth.get("/link", tenantContext, rateLimitBySession, async (c) => {
  const credentials = cloudflareCredentials(c.env);
  if (!credentials) return errorRedirect(c.req.url);
  const config = buildCloudflareConfig(credentials.teamDomain, credentials.clientId);
  const { state, codeVerifier } = await createOidcState(c.env.DB, c.get("tenant").userId);
  const authorizationUrl = await buildCloudflareAuthorizationUrl(config, {
    clientId: credentials.clientId,
    redirectUri: redirectUriFor(c.req.url),
    state,
    codeVerifier,
  });
  return c.redirect(authorizationUrl);
});

// Carries its own single-use secret (state) — not separately rate-limited, same reasoning
// Google's callback gives.
cloudflareOidcAuth.get("/callback", async (c) => {
  const errorParam = c.req.query("error");
  const state = c.req.query("state");
  const code = c.req.query("code");
  if (errorParam || !state || !code) {
    return errorRedirect(c.req.url);
  }

  const credentials = cloudflareCredentials(c.env);
  if (!credentials) return errorRedirect(c.req.url);

  const consumed = await consumeOidcState(c.env.DB, state);
  if (!consumed) {
    return errorRedirect(c.req.url);
  }

  const config = buildCloudflareConfig(credentials.teamDomain, credentials.clientId);

  const exchange = await exchangeCodeForTokens(config, {
    code,
    redirectUri: redirectUriFor(c.req.url),
    codeVerifier: consumed.codeVerifier,
    clientId: credentials.clientId,
    clientSecret: credentials.clientSecret,
  });
  if (!exchange.ok) {
    return errorRedirect(c.req.url);
  }

  const jwks = getCloudflareJwks(credentials.teamDomain, credentials.clientId);

  if (consumed.linkingUserId) {
    const linkResult = await completeCloudflareLink(c.env.DB, config, exchange.idToken, {
      jwks,
      audience: credentials.clientId,
      linkingUserId: consumed.linkingUserId,
    });
    if (!linkResult.ok) {
      return errorRedirect(c.req.url);
    }
    c.header("Set-Cookie", linkResult.cookie);
    return c.redirect(new URL("/app?oidc=linked&provider=cloudflare", c.req.url).toString());
  }

  const result = await completeCloudflareSignIn(c.env.DB, config, exchange.idToken, {
    jwks,
    audience: credentials.clientId,
  });
  if (!result.ok) {
    return errorRedirect(c.req.url);
  }

  c.header("Set-Cookie", result.cookie);
  return c.redirect(new URL("/app?oidc=ok&provider=cloudflare", c.req.url).toString());
});
