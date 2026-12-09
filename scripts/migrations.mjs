#!/usr/bin/env node
// Keeps Supabase migration names unique and in order when several branches
// (or Claude sessions) add migrations at the same time.
//
//   node scripts/migrations.mjs new <name>   create an empty migration, dated now
//   node scripts/migrations.mjs redate       re-date this branch's new migrations
//                                            so they sort after the base branch's
//   node scripts/migrations.mjs check        exit 1 on a duplicate date (CI runs this),
//                                            or with --base, also on a new migration
//                                            dated before the base's newest
//
// Options:
//   --base <ref>   git ref to compare against (default: origin/staging).
//                  "check" with no --base only looks for duplicate dates.
//   --no-fetch     don't `git fetch` an origin/<branch> base first
//
// A migration is "new" when its file name is not in the base ref. `supabase db push`
// refuses a migration dated before the last one already applied, so every new
// migration must be dated after the newest one in the base ref.

import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";

const MIGRATIONS_DIR = "supabase/migrations";
const NAME_RE = /^(\d{14})_([a-z0-9_]+)\.sql$/;

function git(args, opts = {}) {
  return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], ...opts }).trim();
}

function parseArgs(argv) {
  const [command, ...rest] = argv;
  const opts = { command, positional: [], base: undefined, fetch: true };
  for (let i = 0; i < rest.length; i++) {
    if (rest[i] === "--base") opts.base = rest[++i];
    else if (rest[i] === "--no-fetch") opts.fetch = false;
    else opts.positional.push(rest[i]);
  }
  return opts;
}

// "20261209143005" <-> epoch ms, in UTC (same format as `supabase migration new`).
function toMs(version) {
  const m = version.match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/);
  return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
}
function toVersion(ms) {
  return new Date(ms).toISOString().replace(/\D/g, "").slice(0, 14);
}

function localFiles() {
  return readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith(".sql")).sort();
}

function baseFiles(ref) {
  const out = git(["ls-tree", "--name-only", ref, `${MIGRATIONS_DIR}/`]);
  return out ? out.split("\n").map((p) => path.basename(p)).filter((f) => f.endsWith(".sql")) : [];
}

function maybeFetch(ref, fetch) {
  if (!fetch) return;
  const m = ref.match(/^origin\/(.+)$/);
  if (!m) return;
  try {
    git(["fetch", "--quiet", "origin", m[1]]);
  } catch {
    console.warn(`warning: could not fetch origin ${m[1]}; using the local copy of ${ref}`);
  }
}

function newest(files) {
  let max = 0;
  for (const f of files) {
    const m = f.match(NAME_RE);
    if (m) max = Math.max(max, toMs(m[1]));
  }
  return max;
}

// Returns a list of problems; empty means the migrations are fine.
function findProblems(local, base) {
  const problems = [];
  const byVersion = new Map();
  for (const f of local) {
    const m = f.match(NAME_RE);
    if (!m) {
      problems.push(`${f}: name must be <14-digit UTC timestamp>_<lowercase_name>.sql`);
      continue;
    }
    byVersion.set(m[1], [...(byVersion.get(m[1]) ?? []), f]);
  }
  for (const [version, files] of byVersion) {
    if (files.length > 1) problems.push(`duplicate date ${version}: ${files.join(", ")}`);
  }
  if (base) {
    const baseSet = new Set(base);
    const baseNewest = newest(base);
    for (const f of local) {
      const m = f.match(NAME_RE);
      if (m && !baseSet.has(f) && toMs(m[1]) <= baseNewest) {
        problems.push(`${f}: dated at or before the newest base migration (${toVersion(baseNewest)})`);
      }
    }
  }
  return problems;
}

function commandCheck(opts) {
  if (opts.base) maybeFetch(opts.base, opts.fetch);
  const base = opts.base ? baseFiles(opts.base) : undefined;
  const problems = findProblems(localFiles(), base);
  if (problems.length === 0) {
    console.log(`Migrations OK${opts.base ? ` (compared with ${opts.base})` : ""}.`);
    return;
  }
  console.error("Migration problems:");
  for (const p of problems) console.error(`  - ${p}`);
  console.error("\nFix: merge the latest staging into your branch, then run `npm run migration:redate` and commit the renames.");
  process.exit(1);
}

function commandRedate(opts) {
  const ref = opts.base ?? "origin/staging";
  maybeFetch(ref, opts.fetch);
  const base = baseFiles(ref);
  const local = localFiles();
  const problems = findProblems(local, base);
  if (problems.length === 0) {
    console.log(`Nothing to re-date: new migrations already sort after ${ref}.`);
    return;
  }

  const baseSet = new Set(base);
  const fresh = local.filter((f) => !baseSet.has(f) && NAME_RE.test(f));
  const stuck = problems.filter((p) => !fresh.some((f) => p.includes(f)));
  if (stuck.length) {
    console.error(`Re-dating can't fix these (they are in migrations already on ${ref}, or the file name is invalid):`);
    for (const p of stuck) console.error(`  - ${p}`);
    process.exit(1);
  }

  // Keep the branch's own order; start after both "now" and the base's newest.
  let next = Math.max(Date.now() - (Date.now() % 1000), newest(base) + 1000);
  for (const f of fresh) {
    const [, , name] = f.match(NAME_RE);
    const target = `${toVersion(next)}_${name}.sql`;
    next += 1000;
    if (target === f) continue;
    const from = path.join(MIGRATIONS_DIR, f);
    const to = path.join(MIGRATIONS_DIR, target);
    let tracked = true;
    try {
      git(["ls-files", "--error-unmatch", from]);
    } catch {
      tracked = false;
    }
    if (tracked) git(["mv", from, to]);
    else renameSync(from, to);
    console.log(`${f} -> ${target}`);
  }
  console.log("\nCommit the renames. If a migration was already applied to a database by hand, update its row in supabase_migrations.schema_migrations to match.");
}

function commandNew(opts) {
  const name = opts.positional[0];
  if (!name || !/^[a-z0-9_]+$/.test(name)) {
    console.error("Usage: npm run migration:new -- <lowercase_snake_case_name>");
    process.exit(1);
  }
  const ref = opts.base ?? "origin/staging";
  maybeFetch(ref, opts.fetch);
  let base = [];
  try {
    base = baseFiles(ref);
  } catch {
    console.warn(`warning: ${ref} not found; dating against local migrations only`);
  }
  const at = Math.max(Date.now() - (Date.now() % 1000), newest([...base, ...localFiles()]) + 1000);
  const file = path.join(MIGRATIONS_DIR, `${toVersion(at)}_${name}.sql`);
  if (existsSync(file)) {
    console.error(`${file} already exists`);
    process.exit(1);
  }
  writeFileSync(file, "");
  console.log(file);
}

const opts = parseArgs(process.argv.slice(2));
const commands = { new: commandNew, redate: commandRedate, check: commandCheck };
if (!commands[opts.command]) {
  console.error("Usage: node scripts/migrations.mjs <new <name> | redate | check> [--base <ref>] [--no-fetch]");
  process.exit(1);
}
commands[opts.command](opts);
