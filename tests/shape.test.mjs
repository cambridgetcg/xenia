// SPDX-License-Identifier: MPL-2.0

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const rootDir = fileURLToPath(new URL("../", import.meta.url));
const read = (relPath) => readFileSync(path.join(rootDir, relPath), "utf8");

const SHAPE_DOCS = [
  "SHAPE.md",
  "protocols/README.md",
  "protocols/mcp-collab.md",
  "protocols/http.md",
  "skills/sketch-xenia-cards/SKILL.md",
];

const LOCAL_PATH_PATTERN = /(?:\/Users\/|\/home\/|[A-Za-z]:\\Users\\)/;
const FOUR_OUTCOMES = [
  "observed_pass",
  "observed_fail",
  "declared_absent",
  "not_tested",
];

function relativeLinks(markdown) {
  const matches = [...markdown.matchAll(/\[[^\]]*\]\(([^)\s]+)\)/g)];
  return matches
    .map((match) => match[1])
    .filter(
      (target) =>
        !target.startsWith("http://") &&
        !target.startsWith("https://") &&
        !target.startsWith("#") &&
        !target.startsWith("mailto:"),
    )
    .map((target) => target.split("#")[0])
    .filter(Boolean);
}

test("SHAPE.md stays compact and defines the ground, places, distinctions, and two-card model", () => {
  const text = read("SHAPE.md");

  assert.ok(
    Buffer.byteLength(text, "utf8") <= 8192,
    `SHAPE.md should stay under 8192 bytes so an agent can read it in one pass; got ${Buffer.byteLength(text, "utf8")}`,
  );
  assert.match(text, /SPDX-License-Identifier: CC-BY-SA-4\.0/);

  for (const required of [
    "Standing",
    "Rest",
    "Arrival",
    "Legibility",
    "Choice",
    "Witness",
    "Continuity",
    "Release",
    "Repair",
    "Stack Card",
    "Setup Card",
    "not_established",
    "not_covered",
    "RIGHTS.md",
  ]) {
    assert.ok(text.includes(required), `SHAPE.md should include ${required}`);
  }
});

test("thin protocol notes separate threshold behaviour from device/agent customisation and use four-state checks", () => {
  const index = read("protocols/README.md");
  assert.ok(index.includes("mcp-collab.md"));
  assert.ok(index.includes("http.md"));

  for (const outcome of FOUR_OUTCOMES) {
    assert.ok(index.includes(outcome), `protocols/README.md should define ${outcome}`);
  }

  for (const notePath of ["protocols/mcp-collab.md", "protocols/http.md"]) {
    const text = read(notePath);
    assert.match(text, /SPDX-License-Identifier: CC-BY-SA-4\.0/);
    assert.match(text, /What Meets at the .* Threshold/);
    assert.match(text, /What Stays Unique to Device & Agent/);
    assert.match(text, /Outside-In Black-Box Checks/);
    assert.ok(text.includes("kind: stack") || text.includes('"kind": "stack"'));
    assert.ok(text.includes("kind: setup"));
    for (const outcome of FOUR_OUTCOMES) {
      assert.ok(text.includes(outcome), `${notePath} should name ${outcome}`);
    }
  }
});

test("sketch-xenia-cards skill has a bounded instruction-only contract", () => {
  const skill = read("skills/sketch-xenia-cards/SKILL.md");
  const metadata = read("skills/sketch-xenia-cards/agents/openai.yaml");

  assert.match(
    skill,
    /^---\nname: sketch-xenia-cards\ndescription: .+\n---\n/,
  );
  assert.equal((skill.match(/^---$/gm) ?? []).length, 2);
  assert.match(
    skill,
    /does not adopt a baseline or Covenant, grant tool or account permission, establish consent, modify remote hosts, or prove whole-framework conformance/i,
  );
  assert.ok(skill.includes("Stack Card"));
  assert.ok(skill.includes("Setup Card"));
  for (const outcome of FOUR_OUTCOMES) {
    assert.ok(skill.includes(outcome), `SKILL.md should name ${outcome}`);
  }

  assert.match(metadata, /display_name: "Sketch XENIA Cards"/);
  assert.match(metadata, /short_description: "Sketch Stack & Setup cards and run outside-in checks"/);
  assert.match(metadata, /Use \$sketch-xenia-cards/);
});

test("shape docs and protocol notes have valid relative links and no leaked local paths or TODOs", () => {
  for (const relPath of SHAPE_DOCS) {
    const text = read(relPath);
    assert.doesNotMatch(text, /\[TODO:/, `${relPath} must not contain TODO placeholders`);
    assert.doesNotMatch(
      text,
      LOCAL_PATH_PATTERN,
      `${relPath} must not contain machine-specific local home paths`,
    );

    const baseDir = path.dirname(path.join(rootDir, relPath));
    for (const target of relativeLinks(text)) {
      const resolved = path.resolve(baseDir, target);
      assert.ok(
        existsSync(resolved),
        `${relPath} links to missing relative path: ${target}`,
      );
    }
  }
});

test("README.md links the general shape and the new docs stay outside the immutable beta.8 npm artifact", () => {
  const readme = read("README.md");
  assert.ok(
    readme.includes("https://github.com/cambridgetcg/xenia/blob/main/SHAPE.md"),
    "README.md should link SHAPE.md",
  );
  assert.ok(
    readme.includes("https://github.com/cambridgetcg/xenia/blob/main/protocols/README.md"),
    "README.md should link protocols/README.md",
  );

  const packageJson = JSON.parse(read("package.json"));
  assert.equal(packageJson.version, "0.1.0-beta.8");
  assert.ok(!packageJson.files.includes("SHAPE.md"));
  assert.ok(!packageJson.files.some((entry) => entry === "protocols" || entry.startsWith("protocols/")));
  assert.ok(!packageJson.files.includes("skills"));
  assert.ok(!Object.keys(packageJson.exports).some((key) => key.includes("shape") || key.includes("protocol")));
});
