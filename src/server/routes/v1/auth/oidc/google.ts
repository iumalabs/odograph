import { Hono } from "hono";
import { consumeOidcState, createOidcState } from "../../../../db/repository";
import {
  buildGoogleAuthorizationUrl,
  completeGoogleLink,
  completeGoogleSignIn,
  exchangeCodeForTokens,
  googleJwks,
} from "../../../../auth/oidc/google";
import { googleCredentials } from "../../../../auth/oidc/credentials";
import { rateLimitByIp, rateLimitBySession } from "../../../../auth/rate-limit";
import { tenantContext } from "../../../../middleware/tenant-context";
import type { AppEnv } from "../../../../types";

export const googleOidcAuth = new Hono<AppEnv>();

function redirectUriFor(requestUrl: string): string {
  return new URL("/api/v1/auth/oidc/google/callback", requestUrl).toString();
}

// A manually-built Response, not Response.redirect() — that static factory produces a Response
// whose headers are spec-marked immutable, which throws when the security-headers middleware
// (index.ts) tries to attach its headers to it after the fact (issue #286 regression).
function errorRedirect(requestUrl: string): Response {
  return new Response(null, {
    status: 302,
    headers: { Location: new URL("/?oidc=error&provider=google", requestUrl).toString() },
  });
}

// The write-path step (creates an oidc_states row) — rate-limited like magic-link's /request.
googleOidcAuth.get("/start", rateLimitByIp, async (c) => {
  const credentials = googleCredentials(c.env);
  if (!credentials) return errorRedirect(c.req.url);
  const { state, codeVerifier } = await createOidcState(c.env.DB);
  const authorizationUrl = await buildGoogleAuthorizationUrl({
    clientId: credentials.clientId,
    redirectUri: redirectUriFor(c.req.url),
    state,
    codeVerifier,
  });
  return c.redirect(authorizationUrl);
});

// Account linking (specs/005) — requires an already-authenticated session (FR-004/D-004); there is
// no unauthenticated variant of this route, unlike /start.
googleOidcAuth.get("/link", tenantContext, rateLimitBySession, async (c) => {
  const credentials = googleCredentials(c.env);
  if (!credentials) return errorRedirect(c.req.url);
  const { state, codeVerifier } = await createOidcState(c.env.DB, c.get("tenant").userId);
  const authorizationUrl = await buildGoogleAuthorizationUrl({
    clientId: credentials.clientId,
    redirectUri: redirectUriFor(c.req.url),
    state,
    codeVerifier,
  });
  return c.redirect(authorizationUrl);
});

// Carries its own single-use secret (state) — not separately rate-limited, same reasoning
// magic-link's /verify gave (contracts/api.md).
googleOidcAuth.get("/callback", async (c) => {
  const errorParam = c.req.query("error");
  const state = c.req.query("state");
  const code = c.req.query("code");
  if (errorParam || !state || !code) {
    return errorRedirect(c.req.url);
  }

  const credentials = googleCredentials(c.env);
  if (!credentials) return errorRedirect(c.req.url);

  const consumed = await consumeOidcState(c.env.DB, state);
  if (!consumed) {
    return errorRedirect(c.req.url);
  }

  const exchange = await exchangeCodeForTokens({
    code,
    redirectUri: redirectUriFor(c.req.url),
    codeVerifier: consumed.codeVerifier,
    clientId: credentials.clientId,
    clientSecret: credentials.clientSecret,
  });
  if (!exchange.ok) {
    return errorRedirect(c.req.url);
  }

  if (consumed.linkingUserId) {
    const linkResult = await completeGoogleLink(c.env.DB, exchange.idToken, {
      jwks: googleJwks(),
      audience: credentials.clientId,
      linkingUserId: consumed.linkingUserId,
    });
    if (!linkResult.ok) {
      return errorRedirect(c.req.url);
    }
    c.header("Set-Cookie", linkResult.cookie);
    return c.redirect(new URL("/app?oidc=linked&provider=google", c.req.url).toString());
  }

  const result = await completeGoogleSignIn(c.env.DB, exchange.idToken, {
    jwks: googleJwks(),
    audience: credentials.clientId,
  });
  if (!result.ok) {
    return errorRedirect(c.req.url);
  }

  c.header("Set-Cookie", result.cookie);
  return c.redirect(new URL("/app?oidc=ok&provider=google", c.req.url).toString());
});
