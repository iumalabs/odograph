import type { CloudflareOidcSecrets, GoogleOidcSecrets } from "../../types";

// Each OIDC provider is optional. It counts as configured only when all of its secrets are set:
// without this check a missing one ends up in the provider's URL as "undefined" (issue #395).

export function googleCredentials(
  env: GoogleOidcSecrets,
): { clientId: string; clientSecret: string } | null {
  const { GOOGLE_CLIENT_ID: clientId, GOOGLE_CLIENT_SECRET: clientSecret } = env;
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}

export function cloudflareCredentials(
  env: CloudflareOidcSecrets,
): { teamDomain: string; clientId: string; clientSecret: string } | null {
  const {
    CLOUDFLARE_ACCESS_TEAM_DOMAIN: teamDomain,
    CLOUDFLARE_ACCESS_CLIENT_ID: clientId,
    CLOUDFLARE_ACCESS_CLIENT_SECRET: clientSecret,
  } = env;
  return teamDomain && clientId && clientSecret ? { teamDomain, clientId, clientSecret } : null;
}
