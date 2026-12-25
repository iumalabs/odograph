// Headers that identify a person or grant access. Compared in lower case.
const PRIVATE_HEADERS = new Set([
  "authorization",
  "cookie",
  "x-queue-owner",
  "x-telegram-bot-api-secret-token",
]);

// Attributes that only repeat a URL's query string or fragment, or a request body.
const PRIVATE_KEY = /(?:^|[._])(?:query|query_string|fragment)$|^http\.request\.body/;

// The query string and fragment of an absolute URL or a path. A bare "?" in SQL does not match.
const URL_TAIL = /((?:https?:\/\/|\/)[^\s?#"'<>()]*)[?#][^\s"'<>()]*/g;
// The only user input this app puts in a path: our VIN lookup and the NHTSA request it makes.
const VIN_IN_PATH = /(\/(?:vin-lookup|decodevinvalues)\/)[^\s/?#"'<>()]+/gi;

function scrub<T>(value: T): T;
function scrub(value: unknown): unknown {
  if (typeof value === "string") {
    return value.replace(URL_TAIL, "$1").replace(VIN_IN_PATH, "$1:vin");
  }
  if (Array.isArray(value)) return value.map((item) => scrub(item));
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value).filter(([key]) => !PRIVATE_KEY.test(key)).map((
      [key, item],
    ) => [key, scrub(item)]),
  );
}

type ScrubbableEvent = {
  message?: unknown;
  transaction?: unknown;
  request?: { headers?: Record<string, string> };
  exception?: { values?: { value?: string }[] };
  contexts?: unknown;
  spans?: unknown;
  breadcrumbs?: unknown;
};

/**
 * Removes what FR-005 (specs/054-error-monitoring) forbids sending, from errors and performance
 * traces alike. The SDK's `dataCollection` option is not enough: it still attaches request headers
 * and an already-read body to traces, and it keeps query strings (issue #357), which here carry
 * sign-in tokens and search text.
 */
export function scrubEvent<T extends object>(event: T): T {
  const result = { ...event } as T & ScrubbableEvent;
  for (
    const key of [
      "message",
      "transaction",
      "request",
      "contexts",
      "spans",
      "breadcrumbs",
    ] as const
  ) {
    if (result[key] !== undefined) result[key] = scrub(result[key]) as never;
  }
  if (result.request) {
    const { cookies: _cookies, data: _data, env: _env, ...request } = result.request as Record<
      string,
      unknown
    >;
    if (request.headers) {
      request.headers = Object.fromEntries(
        Object.entries(request.headers).filter(([name]) =>
          !PRIVATE_HEADERS.has(name.toLowerCase())
        ),
      );
    }
    result.request = request;
  }
  if (result.exception?.values) {
    result.exception = {
      ...result.exception,
      values: result.exception.values.map((item) => ({ ...item, value: scrub(item.value) })),
    };
  }
  return result;
}

/** For spans the browser SDK sends on their own, outside a trace. */
export function scrubSpan<T extends object>(span: T): T {
  return scrub(span);
}
