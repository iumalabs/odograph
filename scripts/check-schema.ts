/**
 * Fails if src/server/db/schema.sql, the hand-written reference copy of the database schema,
 * differs from the schema that migrations/ creates (issue #339).
 *
 * Builds both in memory and compares every table, column, constraint, index and trigger. Column
 * order is ignored, because `ALTER TABLE ... ADD COLUMN` always puts new columns last.
 */
import { DatabaseSync } from "node:sqlite";

const SCHEMA_PATH = "src/server/db/schema.sql";

/** Splits the text on commas that are not inside parentheses or string literals. */
function splitTopLevel(text: string): string[] {
  const parts = [""];
  let depth = 0;
  let quoted = false;
  for (const char of text) {
    if (char === "'") quoted = !quoted;
    if (!quoted && char === "(") depth++;
    if (!quoted && char === ")") depth--;
    if (!quoted && depth === 0 && char === ",") parts.push("");
    else parts[parts.length - 1] += char;
  }
  return parts;
}

function normalize(sql: string): string {
  return sql.replace(/--.*$/gm, "").replace(/"/g, "").replace(/\s+/g, " ")
    .replace(/ ?([(),;=]) ?/g, "$1").trim();
}

/** Every part of the schema, as one line of text each. */
function describeSchema(database: DatabaseSync): Set<string> {
  const objects = database.prepare(
    "SELECT type, name, sql FROM sqlite_schema WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%'",
  ).all() as { type: string; name: string; sql: string }[];

  const lines = new Set<string>();
  for (const { type, name, sql } of objects) {
    const text = normalize(sql);
    if (type !== "table") {
      lines.add(`${type} ${name}: ${text}`);
      continue;
    }
    const end = text.lastIndexOf(")");
    lines.add(`table ${name}${text.slice(end + 1)}`);
    for (const part of splitTopLevel(text.slice(text.indexOf("(") + 1, end))) {
      lines.add(`table ${name}: ${part.trim()}`);
    }
  }
  return lines;
}

const migrated = new DatabaseSync(":memory:");
const migrations = [...Deno.readDirSync("migrations")].map((entry) => entry.name)
  .filter((name) => name.endsWith(".sql")).sort();
for (const name of migrations) migrated.exec(Deno.readTextFileSync(`migrations/${name}`));

const reference = new DatabaseSync(":memory:");
reference.exec(Deno.readTextFileSync(SCHEMA_PATH));

const expected = describeSchema(migrated);
const actual = describeSchema(reference);
const missing = [...expected].filter((line) => !actual.has(line));
const extra = [...actual].filter((line) => !expected.has(line));

if (missing.length > 0 || extra.length > 0) {
  console.error(`${SCHEMA_PATH} does not match migrations/. Update it to match.`);
  for (const line of missing) console.error(`  missing: ${line}`);
  for (const line of extra) console.error(`  extra:   ${line}`);
  Deno.exit(1);
}
console.log(`Schema reference OK: ${SCHEMA_PATH} matches ${migrations.length} migrations`);
