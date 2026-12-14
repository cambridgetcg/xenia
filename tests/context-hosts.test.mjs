// SPDX-License-Identifier: MPL-2.0

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const rootDir = fileURLToPath(new URL("../", import.meta.url));
const read = (relPath) => readFileSync(path.join(rootDir, relPath), "utf8");

const DOC = "CONTEXT-HOSTS.md";
const LOCAL_PATH_PATTERN = /(?:\/Users\/|\/home\/|[A-Za-z]:\\Users\\|~\/)/;

function excludedRegister() {
  const source = read("tests/hospitality.test.mjs");
  const match = source.match(/const EXCLUDED_REGISTER = (\/.+\/[a-z]*);/);
  assert.ok(match, "tests/hospitality.test.mjs should define EXCLUDED_REGISTER");
  const literal = match[1];
  const lastSlash = literal.lastIndexOf("/");
  return new RegExp(literal.slice(1, lastSlash), literal.slice(lastSlash + 1));
}

function relativeLinks(markdown) {
  return [...markdown.matchAll(/\[[^\]]*\]\(([^)\s]+)\)/g)]
    .map((match) => match[1])
    .filter((target) => !/^(?:https?:|#|mailto:)/.test(target))
    .map((target) => target.split("#")[0])
    .filter(Boolean);
}

test("the context hosts reading is dated, informative, and outside the npm artifact", () => {
  const text = read(DOC);
  assert.match(text, /^<!-- SPDX-License-Identifier: CC-BY-SA-4\.0 -->\n/);
  assert.match(text, /^# Context hosts — harness, predecessor, and orchestrator$/m);
  assert.match(text, /^## Status$/m);
  assert.match(text, /Informative and repository-only/);
  assert.match(text, /Written 2026-12-14/);
  assert.match(text, /`31ee9b5`/);

  for (const place of [
    "Standing",
    "Rest",
    "Arrival",
    "Legibility",
    "Choice",
    "Witness",
    "Continuity",
    "Release",
    "Repair",
  ]) {
    assert.ok(text.includes(`| **${place}** |`), `${DOC} should turn ${place} inward`);
  }

  const packageJson = JSON.parse(read("package.json"));
  assert.ok(!packageJson.files.includes(DOC));
  assert.ok(
    read("README.md").includes(`https://github.com/cambridgetcg/xenia/blob/main/${DOC}`),
    "README.md should link the reading by absolute URL",
  );
});

test("the context hosts reading keeps the house register and leaks no local path", () => {
  const text = read(DOC);
  assert.doesNotMatch(text, excludedRegister());
  assert.doesNotMatch(text, /\bcurrently\b/i);
  assert.doesNotMatch(text, /\bMUST\b/);
  assert.doesNotMatch(text, /\bshipped\b/i);
  assert.doesNotMatch(text, LOCAL_PATH_PATTERN);
  assert.doesNotMatch(text, /\[TODO:/);

  for (const target of relativeLinks(text)) {
    assert.ok(existsSync(path.join(rootDir, target)), `${DOC} links to missing path: ${target}`);
  }
});
