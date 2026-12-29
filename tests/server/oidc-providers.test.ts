import { createExecutionContext, env, waitOnExecutionContext } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import worker from "../../src/server/index";

const ORIGIN = "https://example.com";

const google = { GOOGLE_CLIENT_ID: "google-id", GOOGLE_CLIENT_SECRET: "google-secret" };
const cloudflare = {
  CLOUDFLARE_ACCESS_TEAM_DOMAIN: "test-team",
  CLOUDFLARE_ACCESS_CLIENT_ID: "access-id",
  CLOUDFLARE_ACCESS_CLIENT_SECRET: "access-secret",
};

async function request(
  path: string,
  secrets: Record<string, string> = {},
  init?: RequestInit,
): Promise<Response> {
  const ctx = createExecutionContext();
  const res = await worker.fetch(
    new Request(`${ORIGIN}${path}`, { redirect: "manual", ...init }),
    { ...env, ...secrets },
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return res;
}

async function sessionCookie(): Promise<string> {
  const res = await request("/api/v1/_dev/session", {}, { method: "POST" });
  return (res.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
}

async function stateCount(): Promise<number> {
  const row = await env.DB.prepare("SELECT COUNT(*) AS n FROM oidc_states").first<{ n: number }>();
  return row?.n ?? 0;
}

describe("OIDC provider configuration (issue #395)", () => {
  it("lists only providers whose secrets are all set", async () => {
    const list = async (secrets: Record<string, string>) =>
      (await request("/api/v1/auth/oidc/providers", secrets)).json();

    expect(await list({})).toEqual({ google: false, cloudflare: false });
    expect(await list(google)).toEqual({ google: true, cloudflare: false });
    expect(await list(cloudflare)).toEqual({ google: false, cloudflare: true });
    const { CLOUDFLARE_ACCESS_TEAM_DOMAIN: _, ...partial } = cloudflare;
    expect(await list({ ...partial, GOOGLE_CLIENT_ID: "google-id" })).toEqual({
      google: false,
      cloudflare: false,
    });
  });

  for (const provider of ["google", "cloudflare"] as const) {
    for (const step of ["start", "link"] as const) {
      it(`${provider} /${step} returns to the app when the provider is not configured`, async () => {
        const headers = step === "link" ? { Cookie: await sessionCookie() } : undefined;
        const before = await stateCount();
        const res = await request(`/api/v1/auth/oidc/${provider}/${step}`, {}, { headers });

        expect(res.status).toBe(302);
        expect(res.headers.get("location")).toBe(`${ORIGIN}/?oidc=error&provider=${provider}`);
        expect(await stateCount()).toBe(before);
      });
    }
  }

  it("redirects to a configured provider", async () => {
    const toGoogle = await request("/api/v1/auth/oidc/google/start", google);
    const googleUrl = new URL(toGoogle.headers.get("location") ?? "");
    expect(googleUrl.hostname).toBe("accounts.google.com");
    expect(googleUrl.searchParams.get("client_id")).toBe("google-id");

    const toCloudflare = await request("/api/v1/auth/oidc/cloudflare/start", cloudflare);
    const cloudflareUrl = new URL(toCloudflare.headers.get("location") ?? "");
    expect(cloudflareUrl.hostname).toBe("test-team.cloudflareaccess.com");
    expect(cloudflareUrl.searchParams.get("client_id")).toBe("access-id");
  });
});
