import { expect, test } from "@playwright/test";
import { mapFunctionsToSources, mergeFileStats } from "../support/coverage.ts";

// The same source file is recorded once per test, and by a fresh worker process after every retry
// (issue #89). A function counts as covered if any recording saw it called.
test.describe("mergeFileStats", () => {
  test("a function hit in only one of two recordings counts as covered", () => {
    expect(mergeFileStats({ "1:1": true, "5:1": false }, { "1:1": false, "5:1": true })).toEqual({
      "1:1": true,
      "5:1": true,
    });
  });

  test("a function missed by both recordings stays uncovered", () => {
    expect(mergeFileStats({ "1:1": true, "5:1": false }, { "1:1": true, "5:1": false })).toEqual({
      "1:1": true,
      "5:1": false,
    });
  });

  test("keeps functions that only one recording lists", () => {
    expect(mergeFileStats({ "1:1": true }, { "5:1": false })).toEqual({
      "1:1": true,
      "5:1": false,
    });
  });
});

test.describe("mapFunctionsToSources", () => {
  // Maps every position to the same column of client.tsx, except line 1, which is a dependency.
  const map = {
    findEntry: (line: number, column: number) => ({
      generatedLine: line,
      generatedColumn: column,
      originalSource: line === 1
        ? "../../../node_modules/react/index.js"
        : "../../../src/client/client.tsx",
      originalLine: line + 10,
      originalColumn: column,
    }),
  };
  const source = "aaaa\nbbbb\ncccc";
  const at = (startOffset: number, count: number, endOffset = startOffset + 2) => ({
    ranges: [{ startOffset, endOffset, count }],
  });

  test("reports client functions by source position and ignores dependencies", () => {
    const result = mapFunctionsToSources(source, [at(1, 1), at(6, 1), at(12, 0)], map);

    expect([...result]).toEqual([["src/client/client.tsx", { "11:2": true, "13:3": false }]]);
  });

  test("ignores the bundle's own top-level code", () => {
    expect(mapFunctionsToSources(source, [at(0, 1, source.length)], map).size).toBe(0);
  });
});
