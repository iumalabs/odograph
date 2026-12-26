import { test as base } from "@playwright/test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { SourceMap } from "node:module";

/**
 * Client-side code coverage for the e2e suite, via Chromium's own V8
 * coverage (CDP `page.coverage`) — not vitest/istanbul instrumentation, so
 * nothing in the root `vite.config.ts` needs to change.
 *
 * The suite runs against the built app (see playwright.config.ts's
 * webServer), so the browser executes hashed, minified bundles under
 * `/assets/`. The build also writes source maps, and each function's start
 * position is mapped through them back to its file under `src/client/`.
 *
 * Metric is **function-level coverage** ("was this function called at
 * least once?"), not line/branch coverage — deliberately. V8's block-level
 * coverage data nests nested-range carve-outs inside each function's own
 * range; correctly turning that into line coverage is exactly what
 * v8-to-istanbul exists to do, but it (and istanbul-lib-report) fail to
 * load under Deno's Node-compat `require()` specifically when pulled in
 * transitively through Playwright's own test-file loader (reproduces even
 * though a standalone `deno run` importing the same package directly works
 * fine — a narrower, nested-require-specific interop gap). Function-level
 * coverage needs only each function's own top-level range count, with zero
 * risk of mis-implementing nested-range math, and zero extra dependencies.
 *
 * Only covers what runs *in the browser* — the React client. The Worker/
 * API code (src/server/**) runs in a separate Miniflare process the
 * browser never loads as JS, so it's structurally invisible to this
 * approach; that's server-side test coverage's job (vitest, root project),
 * not this suite's.
 *
 * Opt-in via COVERAGE=1 — startJSCoverage/stopJSCoverage adds real
 * per-test overhead, so a normal `deno task test` run skips it entirely.
 *
 * ## Cross-worker aggregation (issue #89)
 *
 * The accumulator below is a module-level singleton, which only holds data
 * for the current *worker process*. That used to be treated as "the whole
 * run's data", on the assumption that `workers: 1` means one continuous
 * process end to end. That assumption is false: Playwright starts a brand
 * new worker process for every retry (`WorkerInfo.workerIndex` — "When a
 * worker is restarted, for example after a failure, the new worker process
 * gets a new unique workerIndex"), and this suite's own CI runs confirm it
 * empirically — a clean 0-failure run prints this fixture's summary
 * exactly once, but a run with 19 failures (each retried once) printed it
 * 39 times, with the reported percentage bouncing non-monotonically
 * (50.9 → 45.9 → 51.2 → 43 → 50 → ...) instead of trending up, because each
 * new worker's accumulator started empty and its full report write
 * clobbered the previous worker's files.
 *
 * So: per-worker teardown (the `coverageReport` fixture below) now only
 * flushes a *cheap partial* (a JSON dump of this worker's own accumulated
 * `byFile` map) to `PARTIAL_DIR`, one file per worker index — no HTML/XML
 * generation, no full-report write, on every recycle. The real report
 * (summary.txt/index.html/coverage-summary.json/cobertura.xml) is
 * generated exactly once, in `globalTeardown` (see
 * `coverage-global-teardown.ts`), by merging every worker's partial.
 */
export const COVERAGE_ENABLED = process.env.COVERAGE === "1";
// Playwright loads spec/support files as CommonJS, so this is relative to
// the process cwd — always `e2e/` since that's where `deno task
// test:coverage` runs from.
export const OUTPUT_DIR = `${process.cwd()}/coverage`;
export const PARTIAL_DIR = `${OUTPUT_DIR}/.partial`;

// deno-lint-ignore no-explicit-any
type JSCoverageEntry = any;

const BUILD_DIR = `${process.cwd()}/../.cloudflare/output/v1/workers/default/assets`;
const sourceMaps = new Map<string, SourceMap | null>();

/** The source map of a bundle under `/assets/`, or null for any other script. */
function sourceMapFor(url: string): SourceMap | null {
  let pathname: string;
  try {
    pathname = new URL(url).pathname;
  } catch {
    return null;
  }
  if (!/^\/assets\/[^/]+\.js$/.test(pathname)) return null;

  const cached = sourceMaps.get(pathname);
  if (cached !== undefined) return cached;

  const mapPath = `${BUILD_DIR}${pathname}.map`;
  if (!existsSync(mapPath)) {
    throw new Error(
      `Coverage needs source maps, but ${mapPath} is missing. ` +
        `Build the app with "deno task build --sourcemap".`,
    );
  }
  const map = new SourceMap(JSON.parse(readFileSync(mapPath, "utf8")));
  sourceMaps.set(pathname, map);
  return map;
}

/** Whether each function was called, keyed by its `line:column` in the original source file. */
export type FileStats = Record<string, boolean>;

interface V8Function {
  ranges: Array<{ startOffset: number; endOffset: number; count: number }>;
}

/** Maps one bundle's V8 function coverage back to the client source files it was built from. */
export function mapFunctionsToSources(
  source: string,
  functions: V8Function[],
  map: Pick<SourceMap, "findEntry">,
): Map<string, FileStats> {
  const lineStarts = [0];
  for (let i = source.indexOf("\n"); i !== -1; i = source.indexOf("\n", i + 1)) {
    lineStarts.push(i + 1);
  }

  const byFile = new Map<string, FileStats>();
  for (const fn of functions) {
    const range = fn.ranges[0];
    if (!range) continue;
    // V8 reports the script's own top-level code as a function spanning the whole script.
    if (range.startOffset === 0 && range.endOffset >= source.length) continue;

    let line = 0;
    let end = lineStarts.length;
    while (end - line > 1) {
      const middle = (line + end) >> 1;
      if (lineStarts[middle] <= range.startOffset) line = middle;
      else end = middle;
    }
    const entry = map.findEntry(line, range.startOffset - lineStarts[line]);
    if (!("originalSource" in entry)) continue;

    const file = /(?:^|\/)(src\/client\/.+\.tsx?)$/.exec(entry.originalSource)?.[1];
    if (!file) continue;
    const stats = byFile.get(file) ?? {};
    const key = `${entry.originalLine + 1}:${entry.originalColumn + 1}`;
    stats[key] = Boolean(stats[key]) || range.count > 0;
    byFile.set(file, stats);
  }
  return byFile;
}

interface FileRow {
  file: string;
  pct: number;
  covered: number;
  total: number;
  functionHits: boolean[];
}

function xmlEscape(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(
    /"/g,
    "&quot;",
  );
}

/**
 * Cobertura XML — the format GitHub's native "Restrict code coverage" and
 * "Require code quality results" ruleset rules ingest (uploaded via
 * `actions/upload-code-coverage`; see .github/workflows/ci.yml). Cobertura's
 * schema is fundamentally line-level (`<line number hits>`), which this
 * suite doesn't produce — it measures function-level coverage (was this
 * function called at least once?), not per-line execution. Rather than fake
 * line numbers that don't correspond to anything in the real source, each
 * function becomes its own synthetic `<line>` (1-indexed by encounter
 * order within the file) with hits=1/0 — an honest, if coarser-grained,
 * mapping onto Cobertura's schema, not a claim of real line coverage.
 * Classes are grouped into one package per file (directory, dotted) since
 * this suite has no notion of Cobertura's other package-level metrics.
 */
function generateCoberturaXml(rows: FileRow[], totalCovered: number, totalFns: number): string {
  const lineRate = totalFns === 0 ? 0 : totalCovered / totalFns;
  const timestamp = Date.now();

  const classesXml = rows.map((row) => {
    const dir = row.file.includes("/") ? row.file.slice(0, row.file.lastIndexOf("/")) : "";
    const packageName = dir.replace(/\//g, ".") || "root";
    const className = row.file.slice(row.file.lastIndexOf("/") + 1).replace(/\.tsx?$/, "");
    const fileLineRate = row.total === 0 ? 1 : row.covered / row.total;
    const linesXml = row.functionHits
      .map((hit, i) => `        <line number="${i + 1}" hits="${hit ? 1 : 0}" branch="false"/>`)
      .join("\n");
    return {
      packageName,
      xml: `    <package name="${
        xmlEscape(packageName)
      }" line-rate="${fileLineRate}" branch-rate="0" complexity="0">
      <classes>
        <class name="${xmlEscape(className)}" filename="${
        xmlEscape(row.file)
      }" line-rate="${fileLineRate}" branch-rate="0" complexity="0">
          <methods/>
          <lines>
${linesXml}
          </lines>
        </class>
      </classes>
    </package>`,
    };
  });

  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE coverage SYSTEM "http://cobertura.sourceforge.net/xml/coverage-04.dtd">
<coverage line-rate="${lineRate}" branch-rate="0" lines-covered="${totalCovered}" lines-valid="${totalFns}" branches-covered="0" branches-valid="0" complexity="0" version="1.0" timestamp="${timestamp}">
  <sources>
    <source>.</source>
  </sources>
  <packages>
${classesXml.map((c) => c.xml).join("\n")}
  </packages>
</coverage>
`;
}

/**
 * Unions two recordings of the same file: a function counts as covered if
 * either recording saw it called. Recordings can list different functions,
 * because V8 only reports a nested function once its parent has run. The
 * source position identifies a function across tests and worker processes.
 */
export function mergeFileStats(a: FileStats, b: FileStats): FileStats {
  const merged = { ...a };
  for (const [position, hit] of Object.entries(b)) {
    merged[position] = Boolean(merged[position]) || hit;
  }
  return merged;
}

class CoverageAccumulator {
  private byFile = new Map<string, FileStats>();

  add(entries: JSCoverageEntry[]): void {
    for (const entry of entries) {
      const map = sourceMapFor(entry.url);
      if (!map) continue;
      const mapped = mapFunctionsToSources(entry.source ?? "", entry.functions, map);
      for (const [file, stats] of mapped) this.mergeFile(file, stats);
    }
  }

  /** This worker's own accumulated data, serializable to its partial file. */
  toPartial(): Record<string, FileStats> {
    return Object.fromEntries(this.byFile);
  }

  /** Merges one file's stats (e.g. from another worker's partial) into this accumulator. */
  mergeFile(file: string, stats: FileStats): void {
    const existing = this.byFile.get(file);
    this.byFile.set(file, existing ? mergeFileStats(existing, stats) : stats);
  }

  generate(): { overallPct: number; fileCount: number } {
    mkdirSync(OUTPUT_DIR, { recursive: true });

    const rows = [...this.byFile.entries()]
      .map(([file, stats]) => {
        const functionHits = Object.values(stats);
        const total = functionHits.length;
        const covered = functionHits.filter(Boolean).length;
        const pct = total === 0 ? 100 : Math.round((covered / total) * 1000) / 10;
        return { file, pct, covered, total, functionHits };
      })
      .sort((a, b) => a.pct - b.pct);

    let totalCovered = 0;
    let totalFns = 0;
    for (const r of rows) {
      totalCovered += r.covered;
      totalFns += r.total;
    }
    const overallPct = totalFns === 0 ? 0 : Math.round((totalCovered / totalFns) * 1000) / 10;

    const textLines = [
      `Odograph e2e client coverage (function-level: called at least once)`,
      `Overall: ${overallPct}% (${totalCovered}/${totalFns} functions across ${rows.length} files)`,
      ``,
      ...rows.map((r) => `  ${String(r.pct).padStart(5)}%  (${r.covered}/${r.total})  ${r.file}`),
    ];
    writeFileSync(`${OUTPUT_DIR}/summary.txt`, textLines.join("\n") + "\n");

    const rowsHtml = rows.map((r) =>
      `<tr><td>${r.file}</td><td>${r.pct}%</td><td>${r.covered}/${r.total}</td></tr>`
    ).join("\n");
    const html = `<!doctype html><html><head><meta charset="utf-8">
<title>Odograph e2e client coverage</title>
<style>
body{font-family:monospace;padding:24px}
table{border-collapse:collapse;width:100%}
td,th{border:1px solid #ccc;padding:4px 10px;text-align:left}
</style></head><body>
<h1>Odograph e2e client coverage (function-level)</h1>
<p>Overall: <strong>${overallPct}%</strong> (${totalCovered}/${totalFns} functions across ${rows.length} files under src/client/)</p>
<table><thead><tr><th>File</th><th>%</th><th>Functions called / total</th></tr></thead>
<tbody>${rowsHtml}</tbody></table>
</body></html>`;
    writeFileSync(`${OUTPUT_DIR}/index.html`, html);

    // Machine-readable summary for CI's coverage-threshold gate (see
    // support/check-coverage-threshold.ts) — avoids grepping summary.txt.
    writeFileSync(
      `${OUTPUT_DIR}/coverage-summary.json`,
      JSON.stringify(
        {
          overallPct,
          totalCovered,
          totalFunctions: totalFns,
          fileCount: rows.length,
          files: rows.map(({ file, pct, covered, total }) => ({ file, pct, covered, total })),
        },
        null,
        2,
      ),
    );

    writeFileSync(
      `${OUTPUT_DIR}/cobertura.xml`,
      generateCoberturaXml(rows, totalCovered, totalFns),
    );

    return { overallPct, fileCount: rows.length };
  }
}

let accumulator: CoverageAccumulator | null = null;
function getAccumulator(): CoverageAccumulator {
  if (!accumulator) accumulator = new CoverageAccumulator();
  return accumulator;
}

/**
 * Merges every worker's partial (as written by the `coverageReport`
 * fixture below) into one accumulator and generates the real report from
 * it — called exactly once, from `coverage-global-teardown.ts`, after all
 * workers (including retries) have finished.
 */
export function mergeAndGenerate(
  partials: Record<string, FileStats>[],
): { overallPct: number; fileCount: number } {
  const merged = new CoverageAccumulator();
  for (const partial of partials) {
    for (const [file, stats] of Object.entries(partial)) {
      merged.mergeFile(file, stats);
    }
  }
  return merged.generate();
}

// deno-lint-ignore ban-types
export const test = base.extend<{}, { coverageReport: void }>({
  page: async ({ page }, use) => {
    if (!COVERAGE_ENABLED) {
      await use(page);
      return;
    }
    await page.coverage.startJSCoverage({ resetOnNavigation: false });
    await use(page);
    const coverage = await page.coverage.stopJSCoverage();
    getAccumulator().add(coverage);
  },

  // Worker-scoped + auto-use: fires once per worker PROCESS, which is not
  // once per full run — Playwright starts a fresh worker (and thus a fresh
  // module instance, a fresh `accumulator`) on every retry. So this only
  // flushes this worker's own partial to disk; it must not regenerate the
  // real report (see the module doc comment above and
  // `coverage-global-teardown.ts`, which merges every partial exactly
  // once). Playwright parses this function's own parameter list at runtime
  // to resolve fixture dependencies, so the first parameter must be a
  // literal (even if empty) destructuring pattern, not a plain identifier.
  // deno-lint-ignore no-empty-pattern
  coverageReport: [async ({}, use, workerInfo) => {
    await use();
    if (COVERAGE_ENABLED) {
      const partial = getAccumulator().toPartial();
      if (Object.keys(partial).length > 0) {
        mkdirSync(PARTIAL_DIR, { recursive: true });
        writeFileSync(
          `${PARTIAL_DIR}/worker-${workerInfo.workerIndex}.json`,
          JSON.stringify(partial),
        );
      }
    }
  }, { scope: "worker", auto: true }],
});

export { expect } from "@playwright/test";
