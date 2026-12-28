import { Hono } from "hono";
import { cloudflareCredentials, googleCredentials } from "../../../../auth/oidc/credentials";
import type { AppEnv } from "../../../../types";

export const oidcProviders = new Hono<AppEnv>();

// Public: the sign-in screen needs it before there is a session. Says only which providers the
// client may offer, never why one is missing.
oidcProviders.get("/", (c) =>
  c.json({
    google: googleCredentials(c.env) !== null,
    cloudflare: cloudflareCredentials(c.env) !== null,
  }));
