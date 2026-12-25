import * as Sentry from "@sentry/cloudflare";
import { env } from "cloudflare:test";
import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import manifest from "../../.release-please-manifest.json";
import { APP_VERSION } from "../../src/client/version";
import { buildServerMonitoringConfig } from "../../src/server/monitoring/config";
import { scrubEvent } from "../../src/shared/monitoring-scrub";

describe("buildServerMonitoringConfig (specs/054-error-monitoring)", () => {
  it("is enabled only in the production environment (FR-004)", () => {
    expect(buildServerMonitoringConfig({ ...env, ENVIRONMENT: "production" }).enabled).toBe(true);
    expect(buildServerMonitoringConfig({ ...env, ENVIRONMENT: "preview" }).enabled).toBe(false);
    expect(buildServerMonitoringConfig({ ...env, ENVIRONMENT: "development" }).enabled).toBe(
      false,
    );
  });

  it("tags every event with the same release as the app's own version display (FR-010)", () => {
    const config = buildServerMonitoringConfig({ ...env, ENVIRONMENT: "production" });
    expect(config.release).toBe(manifest["."]);
  });

  // FR-010/US2 regression guard (T011): server and client must never drift to different release
  // values — both must resolve to the exact same string the client's own version display shows.
  it("matches src/client/version.ts's APP_VERSION exactly", () => {
    const config = buildServerMonitoringConfig({ ...env, ENVIRONMENT: "production" });
    expect(config.release).toBe(APP_VERSION);
  });

  it("disables cookie, body, and user-info collection at the source (FR-005)", () => {
    const config = buildServerMonitoringConfig({ ...env, ENVIRONMENT: "production" });
    expect(config.dataCollection?.cookies).toBe(false);
    expect(config.dataCollection?.httpBodies).toEqual([]);
    expect(config.dataCollection?.userInfo).toBe(false);
    expect(config.dataCollection?.httpHeaders).toMatchObject({
      request: {
        deny: ["cookie", "authorization", "x-queue-owner", "x-telegram-bot-api-secret-token"],
      },
    });
  });

  it("beforeSend strips a Cookie header, an Authorization header, and a request body, leaving the rest of the event unmodified (FR-005)", () => {
    const config = buildServerMonitoringConfig({ ...env, ENVIRONMENT: "production" });
    const fabricatedEvent = {
      message: "boom",
      request: {
        url: "https://odograph.dev/api/v1/vehicles",
        method: "GET",
        cookies: { session: "abc123" },
        data: { secret: "should-not-leak" },
        headers: {
          Cookie: "session=abc123",
          "X-Telegram-Bot-Api-Secret-Token": "private",
          Authorization: "Bearer abc123",
          "content-type": "application/json",
        },
      },
    };

    // deno-lint-ignore no-explicit-any
    const scrubbed = (config.beforeSend as any)(fabricatedEvent, {});

    expect(scrubbed.message).toBe("boom");
    expect(scrubbed.request.url).toBe("https://odograph.dev/api/v1/vehicles");
    expect(scrubbed.request.cookies).toBeUndefined();
    expect(scrubbed.request.data).toBeUndefined();
    expect(scrubbed.request.headers["X-Telegram-Bot-Api-Secret-Token"]).toBeUndefined();
    expect(scrubbed.request.headers.Cookie).toBeUndefined();
    expect(scrubbed.request.headers.Authorization).toBeUndefined();
    expect(scrubbed.request.headers["content-type"]).toBe("application/json");
  });

  it("filters Telegram URLs and credentials without suppressing unrelated hosts", () => {
    const config = buildServerMonitoringConfig({ ...env, TELEGRAM_BOT_TOKEN: "123:example" });
    for (
      const url of [
        "https://api.telegram.org/file/bot123/photos/1.jpg",
        "https://API.TELEGRAM.ORG:443/bot123/getFile",
        "/bot123:example/sendMessage",
        "/bot123%3Aexample/sendMessage",
      ]
    ) {
      expect(config.beforeBreadcrumb!({ data: { url } }, {})).toBeNull();
      expect(
        config.beforeSendTransaction!({
          type: "transaction",
          spans: [{
            data: {},
            description: "POST " + url,
            span_id: "1",
            trace_id: "2",
            start_timestamp: 1,
            status: "ok",
          }],
        }, {}),
      ).toBeNull();
      expect(config.beforeSend!({ type: undefined, message: "GET " + url }, {})).toBeNull();
    }
    for (
      const url of [
        "https://api.telegram.org.example.com/",
        "https://example.com/api.telegram.org",
        "https://notapi.telegram.org/",
      ]
    ) {
      const crumb = { data: { url } };
      expect(config.beforeBreadcrumb!(crumb, {})).toBe(crumb);
    }
  });
});

// Issue #357: these run a request through the real SDK and read what it would send, because the
// config alone looked right while traces still carried tokens and bodies.
describe("what leaves the Worker (specs/054-error-monitoring FR-005)", () => {
  // Shared by the tests: the SDK keeps one client, and so one transport, for all requests.
  const sent: string[] = [];

  async function sentEnvelopes(path: string): Promise<string> {
    sent.length = 0;
    const pending: Promise<unknown>[] = [];
    const app = new Hono<{ Bindings: Env }>();
    app.post("*", async (c) => {
      await c.req.json();
      await c.env.DB.prepare("SELECT id FROM users WHERE email = ? AND id = ?")
        .bind("private-param", "1").first();
      if (c.req.path === "/boom") throw new Error("Failed on /api/v1/search?q=private-message");
      return c.text("ok");
    });
    app.onError((error, c) => {
      Sentry.captureException(error);
      return c.text("failed", 500);
    });
    const wrapped = Sentry.withSentry(
      (e: Env) => ({
        ...buildServerMonitoringConfig(e),
        tracesSampleRate: 1,
        transport: (options) =>
          Sentry.createTransport(options, (request) => {
            sent.push(
              typeof request.body === "string"
                ? request.body
                : new TextDecoder().decode(request.body),
            );
            return Promise.resolve({ statusCode: 200 });
          }),
      }),
      { fetch: (request, e, ctx) => app.fetch(request, e, ctx) } satisfies ExportedHandler<Env>,
    );
    const response = await wrapped.fetch(
      new Request("https://odograph.example" + path + "?token=private-query", {
        method: "POST",
        headers: {
          Authorization: "Bearer private-bearer",
          Cookie: "session=private-cookie",
          "X-Queue-Owner": "private-owner",
          Referer: "https://odograph.example/app?q=private-referer",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ email: "private-body@example.com" }),
      }) as never,
      { ...env, ENVIRONMENT: "production" } as unknown as Env,
      {
        waitUntil: (promise: Promise<unknown>) => pending.push(promise),
        passThroughOnException: () => {},
      } as never,
    );
    await response.text(); // the trace ends with the response body
    for (let i = 0; i < pending.length; i++) await pending[i];
    return sent.join("\n");
  }

  it("sends a trace without credentials, body or query string", async () => {
    const sent = await sentEnvelopes("/api/v1/vehicles");
    expect(sent).toContain('"type":"transaction"');
    expect(sent).toContain("https://odograph.example/api/v1/vehicles");
    expect(sent).toContain("SELECT id FROM users WHERE email = ? AND id = ?");
    expect(sent).toContain('"content-type":"application/json"');
    expect(sent.match(/private-\w+/g)).toBeNull();
  });

  it("sends an error without them either", async () => {
    const sent = await sentEnvelopes("/boom");
    expect(sent).toContain('"exception"');
    expect(sent).toContain("Failed on /api/v1/search");
    expect(sent.match(/private-\w+/g)).toBeNull();
  });

  it("reports the same error again when the next request fails the same way", async () => {
    for (let i = 0; i < 2; i++) {
      expect(await sentEnvelopes("/boom")).toContain('"exception"');
    }
  });

  it("cleans browser spans and breadcrumbs, including a VIN in the path", () => {
    const url = "https://odograph.example/api/v1/search?q=private-search#private-hash";
    const scrubbed = scrubEvent({
      transaction: "/app/dashboard",
      request: { url: "https://odograph.example/app?private-page" },
      contexts: { trace: { data: { "url.full": url, "url.query": "q=private-search" } } },
      spans: [{
        op: "http.client",
        description: "GET /api/v1/search?q=private-search",
        data: { "http.url": url, "http.query": "?q=private-search", "http.method": "GET" },
      }],
      breadcrumbs: [
        { category: "fetch", data: { url: "/api/v1/vin-lookup/private-vin", status_code: 200 } },
        { category: "navigation", data: { from: "/?private-from", to: "/app" } },
      ],
    });
    expect(JSON.stringify(scrubbed)).not.toContain("private-");
    expect(scrubbed.spans[0]).toEqual({
      op: "http.client",
      description: "GET /api/v1/search",
      data: { "http.url": "https://odograph.example/api/v1/search", "http.method": "GET" },
    });
    expect(scrubbed.breadcrumbs[0]?.data).toEqual({
      url: "/api/v1/vin-lookup/:vin",
      status_code: 200,
    });
    expect(scrubbed.transaction).toBe("/app/dashboard");
  });
});
