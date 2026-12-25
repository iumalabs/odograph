import * as Sentry from "@sentry/react";
import type { ErrorInfo } from "react";

// Browsers word a failed dynamic import() differently: Chrome and Firefox, Safari, Vite's CSS.
const CHUNK_LOAD_ERROR =
  /dynamically imported module|importing a module script failed|unable to preload css/i;

/**
 * Reports an error caught by a React error boundary. React keeps such an error from the global
 * handler the monitoring SDK listens to, so nothing else would (issue #358).
 *
 * A screen that fails to download without a connection is expected. While online it can mean a
 * broken deploy, so then it is reported too.
 */
export function reportViewError(error: Error, info: ErrorInfo, online: boolean): void {
  if (!online && CHUNK_LOAD_ERROR.test(error.message)) return;
  Sentry.captureReactException(error, info, {
    mechanism: { handled: true, type: "auto.function.react.error_boundary" },
  });
}
