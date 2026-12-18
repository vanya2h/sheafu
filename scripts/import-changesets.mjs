#!/usr/bin/env node
// Import pending changesets from other branches into the current checkout.
//
// The release/RC workflows use this so a branch can version changesets that were
// written against `develop` (where feature PRs land) even though that branch never
// runs `changeset version` itself.
//
// Usage:
//   node scripts/import-changesets.mjs --sources origin/develop,origin/staging
//   node scripts/import-changesets.mjs --sources origin/develop,origin/main --skip-recorded --skip-refs origin/main
//
// A changeset is imported when ALL of these hold:
//   - it is not already present in the working tree,
//   - it has never been committed on the current branch (it was already
//     imported or already consumed by a release here) or on any ref given
//     via --skip-refs (e.g. changesets already released on main),
//   - with --skip-recorded: it is not recorded in .changeset/pre.json
//     (already consumed during a pre-release cycle on this branch).
//
// Imported files are staged; nothing is committed — the caller decides.
import { execSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

function fail(message) {
  console.error(`::error::${message}`);
  process.exit(1);
}

const args = process.argv.slice(2);
const sourcesIdx = args.indexOf("--sources");
if (sourcesIdx === -1 || !args[sourcesIdx + 1]) {
  fail("usage: node scripts/import-changesets.mjs --sources <ref>[,<ref>...] [--skip-recorded] [--skip-refs <ref>[,<ref>...]]");
}
const sources = args[sourcesIdx + 1].split(",");
const skipRefsIdx = args.indexOf("--skip-refs");
const skipRefs = skipRefsIdx !== -1 ? (args[skipRefsIdx + 1] ?? "").split(",") : [];
const skipRecorded = args.includes("--skip-recorded");

// git show without trimming — changeset files must keep their trailing newline
function gitOut(cmd) {
  return execSync(cmd, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
}
function gitOutTrim(cmd) {
  return gitOut(cmd).trim();
}

const isChangesetFile = (file) => /^\.changeset\/[^/]+\.md$/.test(file);

const changesetIdsEverCommittedOn = (ref) =>
  new Set(
    gitOutTrim(`git log --format= --name-only ${ref} -- .changeset/`)
      .split("\n")
      .filter(isChangesetFile)
      .map((file) => path.basename(file, ".md"))
  );

// ids ever committed on this branch (imported or consumed by a release)
// plus any extra refs (e.g. changesets already released on main)
const knownOnBranch = changesetIdsEverCommittedOn("HEAD");
for (const ref of skipRefs) {
  for (const id of changesetIdsEverCommittedOn(ref)) knownOnBranch.add(id);
}

// ids already consumed during a pre-release cycle on this branch
let recorded = new Set();
if (skipRecorded && existsSync(".changeset/pre.json")) {
  try {
    recorded = new Set(JSON.parse(readFileSync(".changeset/pre.json", "utf8")).changesets ?? []);
  } catch {
    // unreadable pre.json — treat as empty rather than blocking the release
  }
}

const imported = [];
for (const source of sources) {
  const files = gitOutTrim(`git ls-tree --name-only ${source} .changeset/`)
    .split("\n")
    .filter(isChangesetFile);
  for (const file of files) {
    const id = path.basename(file, ".md");
    if (existsSync(file) || knownOnBranch.has(id) || recorded.has(id)) continue;
    writeFileSync(file, gitOut(`git show ${source}:${file}`));
    imported.push(`${id} (from ${source})`);
  }
}

if (imported.length === 0) {
  console.log("No new pending changesets to import.");
} else {
  console.log(`Imported ${imported.length} changeset(s): ${imported.join(", ")}`);
}
