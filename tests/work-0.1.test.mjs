// SPDX-License-Identifier: MPL-2.0

import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, symlink } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";

import {
  MAX_INPUT_BYTES,
  actionProposalDigest,
  authorityClaimDigest,
  canonicalJson,
  checkWorkRunBytes,
  validateWorkRun,
} from "../work/0.1/check.mjs";

const root = new URL("../", import.meta.url);
const fixedNow = "2026-08-03T16:00:00Z";

async function json(path) {
  return JSON.parse(await readFile(new URL(path, root), "utf8"));
}

const runSchema = await json("work/0.1/run.schema.json");
const problemSchema = await json("work/0.1/problem.schema.json");
const resultSchema = await json("work/0.1/result.schema.json");
const providerManifestSchema = await json("work/0.1/provider-manifest.schema.json");
const completed = await json("work/0.1/examples/completed-effect.json");
const declined = await json("work/0.1/examples/declined.json");
const approvalRequired = await json("work/0.1/examples/approval-required.problem.json");
const authorityUnknown = await json("work/0.1/examples/authority-unknown.problem.json");
const localProviderManifest = await json("work/0.1/examples/local-provider-manifest.json");
const mockGraphReadManifest = await json("work/0.1/examples/mock-graph-read-manifest.json");
const conformanceFixtures = await json("work/0.1/fixtures/conformance.json");
const checkerPath = fileURLToPath(new URL("work/0.1/check.mjs", root));
const completedPath = fileURLToPath(new URL("work/0.1/examples/completed-effect.json", root));
const approvalRequiredPath = fileURLToPath(
  new URL("work/0.1/examples/approval-required.problem.json", root),
);

const ajv = new Ajv2020({ allErrors: true, strict: true });
addFormats(ajv);
ajv.addSchema(problemSchema);
const validateRunSchema = ajv.compile(runSchema);
const validateProblemSchema = ajv.getSchema(problemSchema.$id);
const validateResultSchema = ajv.compile(resultSchema);
const validateProviderManifestSchema = ajv.compile(providerManifestSchema);

function clone(value) {
  return structuredClone(value);
}

function event(run, type) {
  return run.events.find((entry) => entry.type === type);
}

function refreshDigests(run) {
  const authority = event(run, "authority.claimed");
  const proposal = event(run, "action.proposed");
  const authorityDigest = authorityClaimDigest(authority.payload.binding);
  authority.payload.claim_digest = authorityDigest;
  for (const reference of proposal.payload.binding.authority_claims) {
    if (reference.event_id === authority.id) reference.digest = authorityDigest;
  }
  const proposalDigest = actionProposalDigest(proposal.payload.binding);
  proposal.payload.proposal_digest = proposalDigest;
  for (const entry of run.events) {
    if (Object.hasOwn(entry.payload, "proposal_digest")) {
      entry.payload.proposal_digest = proposalDigest;
    }
  }
  for (const evidence of run.evidence) {
    if (evidence.causal_scope?.proposal_event_id === proposal.id) {
      evidence.causal_scope.proposal_digest = proposalDigest;
    }
  }
  return run;
}

function resequenceEvents(run) {
  for (const [index, entry] of run.events.entries()) {
    entry.sequence = index + 1;
    entry.previous_event_id = index === 0 ? null : run.events[index - 1].id;
  }
  run.updated_at = run.events.at(-1).at;
  return run;
}

function issueCodes(run) {
  return new Set(validateWorkRun(run).issues.map(({ code }) => code));
}

function validationFor(run) {
  const validation = validateWorkRun(run);
  assert.equal(validation.schema_valid, true, JSON.stringify(validation.issues));
  return validation;
}

function checkOutcome(validation, id) {
  return validation.checks.find((entry) => entry.id === id)?.outcome;
}

function assertFailedCheck(run, id, code) {
  const validation = validationFor(run);
  assert.equal(checkOutcome(validation, id), "fail", JSON.stringify(validation.issues));
  assert.ok(validation.issues.some((entry) => entry.code === code), JSON.stringify(validation.issues));
  return validation;
}

function checkedResult(run) {
  return checkWorkRunBytes(Buffer.from(JSON.stringify(run)), { now: fixedNow });
}

function addPairActor(run) {
  const id = "urn:xenia:test:actor:human-agent-pair";
  run.actors.push({
    id,
    kind: "human_agent_pair",
    name: "Bounded test pair",
    identity_claims: [],
    pair_members: [
      { actor_id: "urn:xenia:example:actor:steward", role: "human" },
      { actor_id: "urn:xenia:example:actor:helper", role: "agent" },
    ],
    authority_merge: false,
  });
  return id;
}

function authorityBasis(run, kind) {
  return event(run, "authority.claimed").payload.binding.bases
    .find((basis) => basis.kind === kind);
}

function actionAuthorityReference(run) {
  return event(run, "action.proposed").payload.binding.authority_claims[0];
}

function addOfficeIdentityClaim(run) {
  const evidence = {
    id: "urn:xenia:test:evidence:office-attestation",
    kind: "attestation",
    ref: "https://example.invalid/evidence/office-attestation",
    digest: `sha256:${"a".repeat(64)}`,
    description: "Fictitious attestation of one named office, not an authority grant.",
    observed_at: "2026-08-03T11:01:30Z",
    recorded_by_actor_id: "urn:xenia:example:actor:steward",
    scope: "This record claims only that the named actor held one office at the stated time.",
    data_zone_id: "internal_record",
  };
  run.evidence.push(evidence);
  const executorId = event(run, "action.proposed").payload.binding.executor_actor_id;
  const executor = run.actors.find(({ id }) => id === executorId);
  assert.ok(executor);
  executor.identity_claims.push({
    id: "claimed-office",
    statement: "The actor is attested to hold a named office.",
    evidence_state: "attested",
    outcome: "pass",
    evidence_ids: [evidence.id],
  });
  return evidence;
}

test("Work development schemas compile strictly and accept their examples", () => {
  assert.equal(validateRunSchema(completed), true, JSON.stringify(validateRunSchema.errors));
  assert.equal(validateRunSchema(declined), true, JSON.stringify(validateRunSchema.errors));
  assert.equal(validateProblemSchema(approvalRequired), true, JSON.stringify(validateProblemSchema.errors));
  assert.equal(validateProblemSchema(authorityUnknown), true, JSON.stringify(validateProblemSchema.errors));

  const contradiction = clone(approvalRequired);
  contradiction.terminal = true;
  assert.equal(validateProblemSchema(contradiction), false);

  const malformedPair = clone(completed);
  malformedPair.actors.push({
    id: "urn:xenia:test:actor:malformed-pair",
    kind: "human_agent_pair",
    name: "Malformed pair",
    identity_claims: [],
    pair_members: [
      { actor_id: "urn:xenia:example:actor:steward", role: "human" },
      { actor_id: "urn:xenia:example:actor:helper", role: "human" },
    ],
    authority_merge: false,
  });
  assert.equal(validateRunSchema(malformedPair), false);
});

test("the conformance fixture manifest names every hardened boundary", () => {
  assert.equal(
    conformanceFixtures.schema_version,
    "xenia.work.conformance-fixtures/0.1-development",
  );
  assert.equal(conformanceFixtures.base_artifact, "../examples/completed-effect.json");
  assert.deepEqual(
    new Set(conformanceFixtures.cases.map(({ id }) => id)),
    new Set([
      "evidence-record-mutation",
      "authority-evidence-after-claim",
      "asserted-authority-at-execution",
      "authority-positive-basis-missing",
      "identity-claim-is-not-implicitly-authority",
      "authority-basis-selection-missing",
      "authority-basis-selection-nonpassing",
      "authority-selected-evidence-not-in-basis",
      "authority-selected-evidence-scope-mismatch",
      "non-revocable-authority-at-execution",
      "consent-evidence-kind-mismatch",
      "consent-evidence-scope-mismatch",
      "credential-literal",
      "credential-reference-secret",
      "restricted-literal",
      "choice-not-advertised",
      "pair-executor",
      "pair-approver",
      "record-zone-too-broad",
      "record-zone-ignores-unused-zone",
      "recipient-outside-input-zone",
      "causal-evidence-before-receipt",
      "causal-evidence-kind-mismatch",
      "causal-evidence-scope-mismatch",
      "rejection-after-execution",
      "repair-reserve-consumed",
      "result-output-privacy",
      "provider-receipt-evidence-kind-mismatch",
      "effect-evidence-kind-mismatch",
      "unused-causal-scope-missing-event",
    ]),
  );
  for (const fixture of conformanceFixtures.cases) {
    assert.equal(fixture.expected_result, "nonconformant");
    assert.match(fixture.expected_check, /^R\.[A-Z_]+$/);
    assert.match(fixture.expected_issue, /^[a-z][a-z0-9_]+$/);
  }
});

test("the completed and declined runs pass every bounded checker layer", async () => {
  for (const path of [
    "work/0.1/examples/completed-effect.json",
    "work/0.1/examples/declined.json",
  ]) {
    const bytes = await readFile(new URL(path, root));
    const result = checkWorkRunBytes(bytes, { now: fixedNow });
    assert.equal(result.result, "conformant", JSON.stringify(result.issues));
    assert.equal(result.counts.fail, 0);
    assert.equal(result.counts.unknown, 0);
    assert.equal(result.counts.not_run, 0);
    assert.equal(result.observed_at, fixedNow);
    assert.equal(validateResultSchema(result), true, JSON.stringify(validateResultSchema.errors));
    assert.match(result.artifact.sha256, /^sha256:[a-f0-9]{64}$/);
    assert.ok(result.not_established.includes("that an invocation or external effect occurred"));
  }
});

test("the published example carries its currently computed digest vectors", () => {
  const authority = event(completed, "authority.claimed");
  const proposal = event(completed, "action.proposed");
  assert.equal(authority.payload.claim_digest, authorityClaimDigest(authority.payload.binding));
  assert.equal(proposal.payload.proposal_digest, actionProposalDigest(proposal.payload.binding));
});

test("canonical Work JSON is deterministic and rejects ambiguous host values", () => {
  const first = { z: [3, 2, 1], a: { yes: true, no: null } };
  const second = { a: { no: null, yes: true }, z: [3, 2, 1] };
  assert.equal(canonicalJson(first), canonicalJson(second));
  assert.equal(canonicalJson({ "\ufffd": 1, "😀": 2 }), "{\"😀\":2,\"�\":1}");
  assert.equal(canonicalJson(-0), "0");
  assert.throws(() => canonicalJson(Number.MAX_SAFE_INTEGER + 1), /safe integers/);
  assert.throws(() => canonicalJson(1.5), /safe integers/);
  assert.throws(() => canonicalJson("\ud800"), /lone UTF-16 surrogates/);
  const cyclic = {};
  cyclic.self = cyclic;
  assert.throws(() => canonicalJson(cyclic), /cycles/);

  assert.equal(
    actionProposalDigest(first),
    actionProposalDigest(second),
    "member insertion order must not change a binding digest",
  );
});

test("validation does not mutate an already parsed run", () => {
  const candidate = clone(completed);
  const before = JSON.stringify(candidate);
  assert.equal(validateWorkRun(candidate).valid, true);
  assert.equal(JSON.stringify(candidate), before);
});

test("the byte checker fails safely before semantic validation", () => {
  assert.throws(
    () => checkWorkRunBytes(Buffer.from("{}"), { now: "2026-02-30T00:00:00Z" }),
    /uppercase-UTC RFC 3339/,
  );
  const overlongNow = `2026-08-03T16:00:00.${"1".repeat(20)}Z`;
  assert.throws(
    () => checkWorkRunBytes(Buffer.from("{}"), { now: overlongNow }),
    (error) => error instanceof TypeError && !/checker produced an invalid result/.test(error.message),
    "an overlong verifier timestamp must fail input validation, not result construction",
  );
  const cases = [
    [Buffer.from([0xff]), "utf8_decode"],
    [Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from("{}")]), "utf8_bom"],
    [Buffer.from("{", "utf8"), "json_parse"],
    [Buffer.from('{"a":1,"a":2}', "utf8"), "json_key_duplicate"],
  ];
  for (const [bytes, expectedCode] of cases) {
    const result = checkWorkRunBytes(bytes, { now: fixedNow });
    assert.equal(result.result, "nonconformant");
    assert.ok(result.issues.some(({ code }) => code === expectedCode));
    assert.equal(result.run.state, "unavailable");
    assert.equal(validateResultSchema(result), true, JSON.stringify(validateResultSchema.errors));
  }

  const oversized = checkWorkRunBytes(Buffer.alloc(MAX_INPUT_BYTES + 1), { now: fixedNow });
  assert.equal(oversized.result, "indeterminate");
  assert.deepEqual(oversized.artifact, {
    complete: false,
    observed_bytes: MAX_INPUT_BYTES + 1,
  });
  assert.ok(oversized.issues.some(({ code }) => code === "input_limit_exceeded"));
  assert.equal(validateResultSchema(oversized), true, JSON.stringify(validateResultSchema.errors));
});

test("checker results preserve opaque input privacy across parse and semantic failures", () => {
  const duplicateKeySentinel = "private_duplicate_key_sentinel_239bd714";
  const duplicate = checkWorkRunBytes(
    Buffer.from(`{"${duplicateKeySentinel}":1,"${duplicateKeySentinel}":2}`),
    { now: fixedNow },
  );
  assert.ok(duplicate.issues.some(({ code }) => code === "json_key_duplicate"));
  assert.doesNotMatch(JSON.stringify(duplicate), new RegExp(duplicateKeySentinel));

  const malformedValueSentinel = "private_malformed_value_sentinel_81c3a9e5";
  const malformed = checkWorkRunBytes(
    Buffer.from(`{"value":"${malformedValueSentinel}"`),
    { now: fixedNow },
  );
  assert.ok(malformed.issues.some(({ code }) => code === "json_parse"));
  assert.doesNotMatch(JSON.stringify(malformed), new RegExp(malformedValueSentinel));

  const schemaKeySentinel = "private_schema_key_sentinel_9f4e";
  const additionalProperty = clone(completed);
  additionalProperty[schemaKeySentinel] = true;
  const schemaFailure = checkedResult(additionalProperty);
  assert.ok(schemaFailure.issues.some(({ code }) => code === "schema_additional_properties"));
  assert.doesNotMatch(JSON.stringify(schemaFailure), new RegExp(schemaKeySentinel));

  const candidate = clone(completed);
  const runIdSentinel = "urn:xenia:test:run:private-output-sentinel-541be732";
  const targetSentinel = "urn:xenia:test:resource:private-output-sentinel-a37c6920";
  candidate.run_id = runIdSentinel;
  event(candidate, "authority.claimed").payload.binding.run_id = runIdSentinel;
  const action = event(candidate, "action.proposed").payload.binding;
  action.run_id = runIdSentinel;
  action.target = targetSentinel;
  action.expected_effect.target = targetSentinel;
  refreshDigests(candidate);
  const result = checkedResult(candidate);
  assert.equal(result.result, "nonconformant");
  assert.ok(result.issues.some(({ code }) => code === "authority_resource_mismatch"));
  assert.deepEqual(result.run, { state: "available", terminal_state: "completed" });
  assert.match(result.output_handling, /at least as restrictively as the input record/);
  assert.ok(result.not_established.includes(
    "that this checker result is safe to publish or sufficient to authorize dispatch",
  ));
  const serialized = JSON.stringify(result);
  assert.doesNotMatch(serialized, new RegExp(runIdSentinel));
  assert.doesNotMatch(serialized, new RegExp(targetSentinel));
  assert.equal(validateResultSchema(result), true, JSON.stringify(validateResultSchema.errors));
});

test("finite limits, ordering and exact digest binding reject mutations", () => {
  const eventLimit = clone(completed);
  eventLimit.limits.max_events = 9;
  assert.ok(issueCodes(eventLimit).has("event_limit_exceeded"));

  const sequence = clone(completed);
  sequence.events[1].sequence = 3;
  assert.ok(issueCodes(sequence).has("event_sequence_invalid"));

  const proposalMutation = clone(completed);
  event(proposalMutation, "action.proposed").payload.binding.inputs[0].value = "Different notice.";
  assert.ok(issueCodes(proposalMutation).has("proposal_digest_mismatch"));

  const selectionMutation = clone(completed);
  delete actionAuthorityReference(selectionMutation)
    .selected_evidence_ids_by_basis.provider_permission;
  assert.ok(issueCodes(selectionMutation).has("proposal_digest_mismatch"));

  const authorityScope = clone(completed);
  event(authorityScope, "authority.claimed").payload.binding.resources = [
    "urn:xenia:example:resource:other-board",
  ];
  refreshDigests(authorityScope);
  assert.ok(issueCodes(authorityScope).has("authority_resource_mismatch"));

  const expiredApproval = clone(completed);
  event(expiredApproval, "action.proposed").payload.binding.required_approvals[0].expires_at =
    "2026-08-03T11:05:30Z";
  refreshDigests(expiredApproval);
  assert.ok(issueCodes(expiredApproval).has("approval_expired"));
});

test("authority evidence is immutable in the binding and cannot arrive after the claim", () => {
  const evidenceMutation = clone(completed);
  const permission = evidenceMutation.evidence.find(({ id }) => id.endsWith("permission-1"));
  permission.digest = `sha256:${"a".repeat(64)}`;
  assertFailedCheck(evidenceMutation, "R.REFERENCES", "evidence_binding_mismatch");

  const lateEvidence = clone(completed);
  const permissionId = "urn:xenia:example:evidence:permission-1";
  const lateObservedAt = "2026-08-03T11:02:30Z";
  lateEvidence.evidence.find(({ id }) => id === permissionId).observed_at = lateObservedAt;
  for (const basis of event(lateEvidence, "authority.claimed").payload.binding.bases) {
    for (const binding of basis.evidence) {
      if (binding.id === permissionId) binding.observed_at = lateObservedAt;
    }
  }
  refreshDigests(lateEvidence);
  assertFailedCheck(lateEvidence, "R.AUTHORITY", "authority_evidence_after_claim");
});

test("merely asserted authority cannot authorize execution", () => {
  const candidate = clone(completed);
  const technicalControl = event(candidate, "authority.claimed").payload.binding.bases
    .find(({ kind }) => kind === "technical_control");
  technicalControl.evidence_state = "asserted";
  refreshDigests(candidate);
  assertFailedCheck(candidate, "R.AUTHORITY", "asserted_authority_at_execution");
});

test("execution needs at least one positive authority basis", () => {
  const candidate = clone(completed);
  for (const basis of event(candidate, "authority.claimed").payload.binding.bases) {
    basis.outcome = "not_applicable";
    basis.evidence_state = "none";
    basis.evidence = [];
  }
  actionAuthorityReference(candidate).selected_evidence_ids_by_basis = {};
  refreshDigests(candidate);
  assertFailedCheck(candidate, "R.AUTHORITY", "authority_positive_basis_missing");
});

test("an attested title or role claim is not implicitly promoted into authority", () => {
  const candidate = clone(completed);
  addOfficeIdentityClaim(candidate);
  for (const basis of event(candidate, "authority.claimed").payload.binding.bases) {
    basis.outcome = "not_applicable";
    basis.evidence_state = "none";
    basis.evidence = [];
  }
  actionAuthorityReference(candidate).selected_evidence_ids_by_basis = {};
  refreshDigests(candidate);

  assert.equal(validateRunSchema(candidate), true, JSON.stringify(validateRunSchema.errors));
  const validation = assertFailedCheck(
    candidate,
    "R.AUTHORITY",
    "authority_positive_basis_missing",
  );
  assert.equal(validation.issues.some(({ code }) => code === "evidence_reference_missing"), false);
});

test("executed proposals select evidence from each and only passing authority basis", () => {
  const missing = clone(completed);
  delete actionAuthorityReference(missing).selected_evidence_ids_by_basis.provider_permission;
  refreshDigests(missing);
  assertFailedCheck(missing, "R.AUTHORITY", "authority_basis_selection_missing");

  const nonpassing = clone(completed);
  const permissionBinding = clone(authorityBasis(nonpassing, "technical_control").evidence[0]);
  const representative = authorityBasis(nonpassing, "representative_authority");
  representative.subject_actor_ids = ["urn:xenia:example:actor:steward"];
  representative.evidence_state = "tested";
  representative.outcome = "fail";
  representative.evidence = [permissionBinding];
  actionAuthorityReference(nonpassing).selected_evidence_ids_by_basis.representative_authority = [
    permissionBinding.id,
  ];
  refreshDigests(nonpassing);
  const nonpassingValidation = assertFailedCheck(
    nonpassing,
    "R.AUTHORITY",
    "authority_basis_selection_nonpassing",
  );
  assert.ok(nonpassingValidation.issues.some(({ code }) => code === "authority_basis_unresolved"));

  const wrongBasis = clone(completed);
  actionAuthorityReference(wrongBasis).selected_evidence_ids_by_basis.technical_control = [
    "urn:xenia:example:evidence:consent-1",
  ];
  refreshDigests(wrongBasis);
  assertFailedCheck(
    wrongBasis,
    "R.REFERENCES",
    "authority_selected_evidence_not_in_basis",
  );

  const neverExecuted = clone(completed);
  actionAuthorityReference(neverExecuted).selected_evidence_ids_by_basis = {};
  const proposalIndex = neverExecuted.events.findIndex(({ type }) => type === "action.proposed");
  neverExecuted.events = neverExecuted.events.slice(0, proposalIndex + 1);
  neverExecuted.events.push({
    id: "closed-without-action-1",
    sequence: 6,
    type: "work.closed",
    at: "2026-08-03T11:04:00Z",
    actor_id: "urn:xenia:example:actor:helper",
    previous_event_id: "proposal-1",
    payload: {
      outcome: "no_action",
      summary: "The proposal was recorded but no external action was started.",
      limitations: ["No authority evidence was selected for execution."],
    },
  });
  neverExecuted.evidence = neverExecuted.evidence.filter(
    ({ id }) => !id.endsWith(":receipt-1") && !id.endsWith(":observation-1"),
  );
  neverExecuted.terminal_state = "closed";
  neverExecuted.terminal_event_id = "closed-without-action-1";
  neverExecuted.updated_at = "2026-08-03T11:04:00Z";
  refreshDigests(neverExecuted);
  const neverExecutedValidation = validationFor(neverExecuted);
  assert.equal(checkOutcome(neverExecutedValidation, "R.AUTHORITY"), "pass");
});

test("title evidence explicitly selected as authority still needs a matching action scope", () => {
  const candidate = clone(completed);
  const officeEvidence = addOfficeIdentityClaim(candidate);
  const officeBinding = clone(authorityBasis(candidate, "technical_control").evidence[0]);
  Object.assign(officeBinding, {
    id: officeEvidence.id,
    kind: officeEvidence.kind,
    digest: officeEvidence.digest,
    observed_at: officeEvidence.observed_at,
    recorded_by_actor_id: officeEvidence.recorded_by_actor_id,
    scope: officeEvidence.scope,
  });
  delete officeBinding.action_scope;
  for (const basis of event(candidate, "authority.claimed").payload.binding.bases) {
    basis.outcome = "not_applicable";
    basis.evidence_state = "none";
    basis.evidence = [];
  }
  const representative = authorityBasis(candidate, "representative_authority");
  representative.subject_actor_ids = ["urn:xenia:example:actor:steward"];
  representative.evidence_state = "attested";
  representative.outcome = "pass";
  representative.evidence = [officeBinding];
  actionAuthorityReference(candidate).selected_evidence_ids_by_basis = {
    representative_authority: [officeEvidence.id],
  };
  refreshDigests(candidate);

  assert.equal(validateRunSchema(candidate), true, JSON.stringify(validateRunSchema.errors));
  const validation = assertFailedCheck(
    candidate,
    "R.AUTHORITY",
    "authority_selected_evidence_scope_mismatch",
  );
  assert.equal(checkOutcome(validation, "R.REFERENCES"), "pass", JSON.stringify(validation.issues));
});

test("selected authority scope is exact while unselected supporting evidence may stay broad", () => {
  const permissionId = "urn:xenia:example:evidence:permission-1";
  const scopeMutations = [
    ["run_id", (scope) => { scope.run_id = "urn:xenia:test:run:other"; }],
    ["purpose", (scope) => { scope.purpose = "Perform a different bounded action."; }],
    ["operation", (scope) => { scope.operation = "notice.update"; }],
    ["target", (scope) => { scope.target = "urn:xenia:example:resource:other-board"; }],
    ["data_zone_ids", (scope) => { scope.data_zone_ids = ["internal_record"]; }],
    ["expected_effect.kind", (scope) => { scope.expected_effect.kind = "update"; }],
    ["expected_effect.summary", (scope) => {
      scope.expected_effect.summary = "Update a different fictitious notice.";
    }],
    ["expected_effect.target", (scope) => {
      scope.expected_effect.target = "urn:xenia:example:resource:other-board";
    }],
    ["expected_effect.reversibility", (scope) => {
      scope.expected_effect.reversibility = "compensatable";
    }],
    ["expected_effect.evidence_plan", (scope) => {
      scope.expected_effect.evidence_plan = "Inspect a different target.";
    }],
    ["expected_effect.affected_actor_ids", (scope) => {
      scope.expected_effect.affected_actor_ids = ["urn:xenia:example:actor:helper"];
    }],
  ];
  for (const [field, mutate] of scopeMutations) {
    const wrongScope = clone(completed);
    mutate(wrongScope.evidence.find(({ id }) => id === permissionId).action_scope);
    for (const basis of event(wrongScope, "authority.claimed").payload.binding.bases) {
      for (const binding of basis.evidence) {
        if (binding.id === permissionId) mutate(binding.action_scope);
      }
    }
    refreshDigests(wrongScope);
    const wrongValidation = assertFailedCheck(
      wrongScope,
      "R.AUTHORITY",
      "authority_selected_evidence_scope_mismatch",
    );
    assert.equal(
      checkOutcome(wrongValidation, "R.REFERENCES"),
      field === "run_id" ? "fail" : "pass",
      `${field}: ${JSON.stringify(wrongValidation.issues)}`,
    );
  }

  const broadSupport = clone(completed);
  const broadEvidence = clone(broadSupport.evidence.find(({ id }) => id === permissionId));
  broadEvidence.id = "urn:xenia:test:evidence:broad-control-policy";
  broadEvidence.ref = "https://example.invalid/evidence/broad-control-policy";
  broadEvidence.digest = `sha256:${"b".repeat(64)}`;
  broadEvidence.description = "Fictitious broad supporting policy with no action applicability claim.";
  broadEvidence.scope = "Broad supporting material not selected by this proposal.";
  delete broadEvidence.action_scope;
  broadSupport.evidence.push(broadEvidence);
  const broadBinding = clone(authorityBasis(broadSupport, "technical_control").evidence[0]);
  Object.assign(broadBinding, {
    id: broadEvidence.id,
    kind: broadEvidence.kind,
    digest: broadEvidence.digest,
    observed_at: broadEvidence.observed_at,
    recorded_by_actor_id: broadEvidence.recorded_by_actor_id,
    scope: broadEvidence.scope,
  });
  delete broadBinding.action_scope;
  authorityBasis(broadSupport, "technical_control").evidence.push(broadBinding);
  refreshDigests(broadSupport);
  const broadValidation = validationFor(broadSupport);
  assert.equal(checkOutcome(broadValidation, "R.REFERENCES"), "pass");
  assert.equal(checkOutcome(broadValidation, "R.AUTHORITY"), "pass");

  const selectedBroadSupport = clone(broadSupport);
  actionAuthorityReference(
    selectedBroadSupport,
  ).selected_evidence_ids_by_basis.technical_control.push(broadEvidence.id);
  refreshDigests(selectedBroadSupport);
  const selectedBroadValidation = assertFailedCheck(
    selectedBroadSupport,
    "R.AUTHORITY",
    "authority_selected_evidence_scope_mismatch",
  );
  assert.equal(
    checkOutcome(selectedBroadValidation, "R.REFERENCES"),
    "pass",
    JSON.stringify(selectedBroadValidation.issues),
  );
});

test("non-revocable authority cannot support an execution start", () => {
  const candidate = clone(completed);
  event(candidate, "authority.claimed").payload.binding.revocable = false;
  refreshDigests(candidate);
  assertFailedCheck(candidate, "R.AUTHORITY", "non_revocable_authority_at_execution");
});

test("authority diagnostics follow claim IDs when execution lists them in another order", () => {
  const candidate = clone(completed);
  const firstAuthority = event(candidate, "authority.claimed");
  const secondAuthority = clone(firstAuthority);
  secondAuthority.id = "authority-2";
  secondAuthority.payload.binding.claim_event_id = secondAuthority.id;
  secondAuthority.payload.claim_digest = authorityClaimDigest(secondAuthority.payload.binding);
  candidate.events.splice(candidate.events.indexOf(firstAuthority) + 1, 0, secondAuthority);
  candidate.limits.max_events += 1;
  resequenceEvents(candidate);

  const proposalReference = actionAuthorityReference(candidate);
  event(candidate, "action.proposed").payload.binding.authority_claims.push({
    event_id: secondAuthority.id,
    digest: secondAuthority.payload.claim_digest,
    selected_evidence_ids_by_basis: clone(proposalReference.selected_evidence_ids_by_basis),
  });
  event(candidate, "execution.started").payload.authority_claim_event_ids = [
    secondAuthority.id,
    firstAuthority.id,
  ];
  firstAuthority.payload.binding.revocable = false;
  refreshDigests(candidate);

  const validation = assertFailedCheck(
    candidate,
    "R.AUTHORITY",
    "non_revocable_authority_at_execution",
  );
  const issue = validation.issues.find(
    ({ code }) => code === "non_revocable_authority_at_execution",
  );
  const executionIndex = candidate.events.findIndex(({ type }) => type === "execution.started");
  assert.equal(
    issue.path,
    `$.events[${executionIndex}].payload.authority_claim_event_ids[1]`,
  );
});

test("affected-party consent uses consent-specific evidence", () => {
  const candidate = clone(completed);
  const bases = event(candidate, "authority.claimed").payload.binding.bases;
  const permissionEvidence = bases.find(({ kind }) => kind === "technical_control").evidence[0];
  const consent = bases.find(({ kind }) => kind === "affected_party_consent");
  consent.evidence = [clone(permissionEvidence)];
  actionAuthorityReference(candidate).selected_evidence_ids_by_basis.affected_party_consent = [
    permissionEvidence.id,
  ];
  refreshDigests(candidate);
  assertFailedCheck(candidate, "R.AUTHORITY", "consent_evidence_kind_mismatch");
});

test("affected-party consent evidence binds exact subjects and action scope", () => {
  const wrongScope = clone(completed);
  const scopeEvidence = wrongScope.evidence.find(({ id }) => id.endsWith(":consent-1"));
  const scopeBinding = event(wrongScope, "authority.claimed").payload.binding.bases
    .find(({ kind }) => kind === "affected_party_consent").evidence[0];
  scopeEvidence.scope = "Unrelated visitor consent for an unrelated weather survey.";
  scopeBinding.scope = scopeEvidence.scope;
  scopeEvidence.action_scope.purpose = "Run an unrelated weather survey.";
  scopeBinding.action_scope.purpose = scopeEvidence.action_scope.purpose;
  refreshDigests(wrongScope);
  assertFailedCheck(wrongScope, "R.AUTHORITY", "consent_evidence_scope_mismatch");

  const wrongSubjects = clone(completed);
  const subjectEvidence = wrongSubjects.evidence.find(({ id }) => id.endsWith(":consent-1"));
  const subjectBinding = event(wrongSubjects, "authority.claimed").payload.binding.bases
    .find(({ kind }) => kind === "affected_party_consent").evidence[0];
  subjectEvidence.consent_subject_actor_ids = ["urn:xenia:example:actor:helper"];
  subjectBinding.consent_subject_actor_ids = clone(subjectEvidence.consent_subject_actor_ids);
  refreshDigests(wrongSubjects);
  assertFailedCheck(wrongSubjects, "R.AUTHORITY", "consent_evidence_subject_mismatch");

  const unselectedWrongScope = clone(completed);
  const consentId = "urn:xenia:example:evidence:consent-1";
  const unselectedConsent = clone(
    unselectedWrongScope.evidence.find(({ id }) => id === consentId),
  );
  unselectedConsent.id = "urn:xenia:test:evidence:unselected-consent";
  unselectedConsent.ref = "https://example.invalid/evidence/unselected-consent";
  unselectedConsent.digest = `sha256:${"c".repeat(64)}`;
  unselectedConsent.action_scope.purpose = "Consent to a different proposed action.";
  unselectedWrongScope.evidence.push(unselectedConsent);
  const unselectedConsentBinding = clone(
    authorityBasis(unselectedWrongScope, "affected_party_consent").evidence[0],
  );
  Object.assign(unselectedConsentBinding, {
    id: unselectedConsent.id,
    digest: unselectedConsent.digest,
    action_scope: clone(unselectedConsent.action_scope),
  });
  authorityBasis(unselectedWrongScope, "affected_party_consent").evidence.push(
    unselectedConsentBinding,
  );
  refreshDigests(unselectedWrongScope);
  assertFailedCheck(
    unselectedWrongScope,
    "R.AUTHORITY",
    "consent_evidence_scope_mismatch",
  );
});

test("credential-shaped and restricted literals fail without echoing their values", () => {
  const credentialValue = "sk-XENIA_PRIVATE_SENTINEL_8d9170f4";
  const credential = clone(completed);
  const credentialInput = event(credential, "action.proposed").payload.binding.inputs[0];
  credentialInput.name = "api_token";
  credentialInput.value = credentialValue;
  refreshDigests(credential);
  const credentialResult = checkedResult(credential);
  assert.equal(credentialResult.result, "nonconformant");
  assert.ok(credentialResult.issues.some(({ code }) => code === "credential_literal_forbidden"));
  assert.doesNotMatch(JSON.stringify(credentialResult), new RegExp(credentialValue));
  assert.equal(validateResultSchema(credentialResult), true, JSON.stringify(validateResultSchema.errors));

  const restrictedValue = "RESTRICTED_LITERAL_SENTINEL_4c6f82a1";
  const restricted = clone(completed);
  const zone = restricted.data_zones.find(({ id }) => id === "public_content");
  zone.classification = "restricted";
  event(restricted, "authority.claimed").payload.binding.data_zones[0].classification = "restricted";
  const restrictedAction = event(restricted, "action.proposed").payload.binding;
  restrictedAction.data_zones[0].classification = "restricted";
  restrictedAction.inputs[0].value = restrictedValue;
  refreshDigests(restricted);
  const restrictedResult = checkedResult(restricted);
  assert.equal(restrictedResult.result, "nonconformant");
  assert.ok(restrictedResult.issues.some(({ code }) => code === "literal_protected_data"));
  assert.doesNotMatch(JSON.stringify(restrictedResult), new RegExp(restrictedValue));
  assert.equal(validateResultSchema(restrictedResult), true, JSON.stringify(validateResultSchema.errors));
});

test("credential references cannot carry secret material or echo it", () => {
  const secret = "sk-XENIA_CREDENTIAL_REF_SENTINEL_72a9f4c1";
  const candidate = clone(completed);
  event(candidate, "action.proposed").payload.binding.inputs[0] = {
    name: "service_credential",
    kind: "credential_ref",
    ref: `https://credentials.invalid/resolve?access_token=${secret}`,
    data_zone_id: "public_content",
    purpose: "Resolve one separately authorized credential.",
  };
  refreshDigests(candidate);
  const result = checkedResult(candidate);
  assert.equal(result.result, "nonconformant");
  assert.ok(result.issues.some(({ code }) => code === "credential_ref_secret_forbidden"));
  assert.doesNotMatch(JSON.stringify(result), new RegExp(secret));
  assert.equal(validateResultSchema(result), true, JSON.stringify(validateResultSchema.errors));
});

test("a human-agent pair is descriptive, not an execution or approval principal", () => {
  const pairExecutor = clone(completed);
  const executorId = addPairActor(pairExecutor);
  event(pairExecutor, "authority.claimed").payload.binding.executor_actor_id = executorId;
  event(pairExecutor, "action.proposed").payload.binding.executor_actor_id = executorId;
  const execution = event(pairExecutor, "execution.started");
  execution.actor_id = executorId;
  execution.payload.executor_actor_id = executorId;
  refreshDigests(pairExecutor);
  assertFailedCheck(pairExecutor, "R.AUTHORITY", "pair_execution_unsupported");

  const pairApprover = clone(completed);
  const approverId = addPairActor(pairApprover);
  event(pairApprover, "action.proposed").payload.binding.required_approvals[0].actor_id = approverId;
  const approval = event(pairApprover, "execution.approved");
  approval.actor_id = approverId;
  approval.payload.approver_actor_id = approverId;
  refreshDigests(pairApprover);
  assertFailedCheck(pairApprover, "R.APPROVALS", "pair_approval_unsupported");
});

test("a work-choice event must be advertised by the offer", () => {
  const candidate = clone(completed);
  event(candidate, "work.offered").payload.exit_options =
    event(candidate, "work.offered").payload.exit_options.filter((choice) => choice !== "ask");
  candidate.events.splice(1, 0, {
    id: "ask-unadvertised-1",
    sequence: 2,
    type: "work.asked",
    at: "2026-08-03T11:00:30Z",
    actor_id: "urn:xenia:example:actor:helper",
    previous_event_id: "offer-1",
    payload: {
      to_actor_ids: ["urn:xenia:example:actor:steward"],
      question: "May this unadvertised choice be used?",
      data_zone_id: "internal_record",
      reply_ref: "https://example.invalid/reply/unadvertised-choice",
      cancel_ref: "https://example.invalid/cancel/unadvertised-choice",
      no_penalty: true,
    },
  });
  resequenceEvents(candidate);
  assertFailedCheck(candidate, "R.STATE", "choice_not_advertised");
});

test("post-acceptance cancellation is not held hostage by the offer allowlist", () => {
  const candidate = clone(completed);
  event(candidate, "work.offered").payload.exit_options =
    event(candidate, "work.offered").payload.exit_options.filter((choice) => choice !== "cancel");
  const terminal = event(candidate, "work.completed");
  terminal.id = "cancel-1";
  terminal.type = "work.cancelled";
  terminal.actor_id = "urn:xenia:example:actor:helper";
  terminal.payload = {
    reason_state: "withheld",
    effective_boundary: "before_next_external_effect",
    no_penalty: true,
  };
  candidate.terminal_state = "cancelled";
  candidate.terminal_event_id = terminal.id;
  const validation = validationFor(candidate);
  assert.equal(checkOutcome(validation, "R.STATE"), "pass", JSON.stringify(validation.issues));
  assert.ok(!validation.issues.some(({ code }) => code === "choice_not_advertised"));
});

test("the whole-record data zone protects embedded non-public material", () => {
  const candidate = clone(completed);
  candidate.record_data_zone_id = "public_content";
  assertFailedCheck(candidate, "R.STATE", "record_zone_classification_too_broad");
});

test("the whole-record zone covers every non-public declared zone, including unused zones", () => {
  const candidate = clone(completed);
  candidate.data_zones.push({
    id: "unused_restricted",
    description: "A deliberately unused restricted zone.",
    classification: "restricted",
    purpose: "Exercise whole-record coverage.",
    audience: {
      mode: "actors",
      actor_ids: ["urn:xenia:example:actor:steward"],
    },
    retention: {
      mode: "until",
      until: "2026-08-04T11:00:00Z",
    },
  });
  assertFailedCheck(candidate, "R.STATE", "record_zone_classification_too_broad");
});

test("action recipients stay within every bound data-zone audience", () => {
  const candidate = clone(completed);
  const audience = {
    mode: "actors",
    actor_ids: ["urn:xenia:example:actor:helper"],
  };
  candidate.data_zones.find(({ id }) => id === "public_content").audience = clone(audience);
  event(candidate, "authority.claimed").payload.binding.data_zones[0].audience = clone(audience);
  event(candidate, "action.proposed").payload.binding.data_zones[0].audience = clone(audience);
  refreshDigests(candidate);
  assertFailedCheck(candidate, "R.STATE", "recipient_out_of_data_zone_audience");
});

test("the terminal event leaves the two declared repair slots unused", () => {
  const boundary = refreshDigests(clone(completed));
  boundary.limits.max_events = 12;
  const boundaryValidation = validationFor(boundary);
  assert.equal(checkOutcome(boundaryValidation, "R.LIMITS_PLAN"), "pass", JSON.stringify(boundaryValidation.issues));

  const consumed = refreshDigests(clone(completed));
  consumed.limits.max_events = 11;
  assertFailedCheck(consumed, "R.LIMITS_PLAN", "repair_reserve_consumed");
});

test("tested causal evidence is appropriate and post-receipt", () => {
  const candidate = clone(completed);
  event(candidate, "effect.observed").payload.causal_claim.evidence_ids = [
    "urn:xenia:example:evidence:consent-1",
  ];
  const validation = assertFailedCheck(
    candidate,
    "R.EFFECTS",
    "causal_evidence_before_receipt",
  );
  assert.ok(validation.issues.some(({ code }) => code === "causal_evidence_kind_mismatch"));

  const receiptEqual = clone(completed);
  receiptEqual.evidence.find(({ id }) => id.endsWith(":observation-1")).observed_at =
    event(receiptEqual, "execution.receipt").at;
  assertFailedCheck(receiptEqual, "R.EFFECTS", "causal_evidence_before_receipt");

  const unrelated = clone(completed);
  const unrelatedEvidence = clone(unrelated.evidence.find(({ id }) => id.endsWith(":observation-1")));
  unrelatedEvidence.id = "urn:xenia:test:evidence:unrelated-weather-test";
  unrelatedEvidence.kind = "test_result";
  unrelatedEvidence.ref = "https://example.invalid/evidence/unrelated-weather-test";
  unrelatedEvidence.digest = "sha256:abababababababababababababababababababababababababababababababab";
  unrelatedEvidence.observed_at = "2026-08-03T11:07:30Z";
  unrelatedEvidence.scope = "Test result for an unrelated weather widget.";
  delete unrelatedEvidence.causal_scope;
  unrelated.evidence.push(unrelatedEvidence);
  event(unrelated, "effect.observed").payload.causal_claim.evidence_ids = [unrelatedEvidence.id];
  assertFailedCheck(unrelated, "R.EFFECTS", "causal_evidence_scope_mismatch");
});

test("provider response, observed effect and terminal state remain separate", () => {
  const missingObservation = clone(completed);
  const observationIndex = missingObservation.events.findIndex(({ type }) => type === "effect.observed");
  missingObservation.events.splice(observationIndex, 1);
  const terminal = event(missingObservation, "work.completed");
  terminal.sequence = 9;
  terminal.previous_event_id = "receipt-1";
  const missingCodes = issueCodes(missingObservation);
  assert.ok(missingCodes.has("effect_observation_missing"));
  assert.ok(missingCodes.has("completion_without_confirmed_effect"));

  const postTerminal = clone(completed);
  const observation = event(postTerminal, "effect.observed");
  const completion = event(postTerminal, "work.completed");
  postTerminal.events.splice(postTerminal.events.indexOf(observation), 2, completion, observation);
  completion.sequence = 9;
  completion.at = "2026-08-03T11:08:00Z";
  completion.previous_event_id = "receipt-1";
  observation.sequence = 10;
  observation.at = "2026-08-03T11:09:00Z";
  observation.previous_event_id = "complete-1";
  assert.ok(issueCodes(postTerminal).has("post_terminal_effect"));
});

test("a proposal cannot be rejected after its execution has started", () => {
  const candidate = clone(completed);
  const proposal = event(candidate, "action.proposed");
  const executionIndex = candidate.events.findIndex(({ type }) => type === "execution.started");
  candidate.events.splice(executionIndex + 1, 0, {
    id: "late-rejection-1",
    sequence: executionIndex + 2,
    type: "action.rejected",
    at: "2026-08-03T11:06:30Z",
    actor_id: "urn:xenia:example:actor:steward",
    previous_event_id: "execution-1",
    payload: {
      proposal_event_id: proposal.id,
      proposal_digest: proposal.payload.proposal_digest,
      rejected_by_actor_id: "urn:xenia:example:actor:steward",
      problem: clone(approvalRequired),
    },
  });
  resequenceEvents(candidate);
  assertFailedCheck(candidate, "R.PROBLEMS", "rejection_after_execution");
});

test("corrections append but must target an earlier event", () => {
  const candidate = clone(completed);
  candidate.updated_at = "2026-08-03T11:10:00Z";
  candidate.events.push({
    id: "correction-1",
    sequence: 11,
    type: "correction.appended",
    at: candidate.updated_at,
    actor_id: "urn:xenia:example:actor:steward",
    previous_event_id: "complete-1",
    payload: {
      target_event_ids: ["missing-event"],
      kind: "clarification",
      statement: "This fictitious correction deliberately names no existing event.",
      evidence_ids: [],
      tombstones: [],
    },
  });
  assert.equal(validateRunSchema(candidate), true, JSON.stringify(validateRunSchema.errors));
  assert.ok(issueCodes(candidate).has("event_reference_missing"));
});

test("the CLI has pure JSON output and stable exit classes", () => {
  const conformant = spawnSync(process.execPath, [checkerPath, completedPath, "--json"], {
    encoding: "utf8",
  });
  assert.equal(conformant.status, 0, conformant.stderr);
  assert.equal(JSON.parse(conformant.stdout).result, "conformant");
  assert.equal(conformant.stderr, "");

  const nonRun = spawnSync(process.execPath, [
    checkerPath,
    approvalRequiredPath,
    "--json",
  ], { encoding: "utf8" });
  assert.equal(nonRun.status, 1, nonRun.stderr);
  assert.equal(JSON.parse(nonRun.stdout).result, "nonconformant");

  const misuse = spawnSync(process.execPath, [checkerPath], { encoding: "utf8" });
  assert.equal(misuse.status, 2);
  assert.match(misuse.stderr, /^Usage:/);

  const help = spawnSync(process.execPath, [checkerPath, "--help"], { encoding: "utf8" });
  assert.equal(help.status, 0);
  assert.match(help.stdout, /performs no network/);
});

test("the CLI fails closed through a linked directory under --preserve-symlinks-main", async (t) => {
  const tempDir = await mkdtemp(join(tmpdir(), "xenia-work-symlink-"));
  t.after(() => rm(tempDir, { recursive: true, force: true }));
  const linkedRepo = join(tempDir, "repo-link");
  await symlink(fileURLToPath(root), linkedRepo);
  const linkedChecker = join(linkedRepo, "work", "0.1", "check.mjs");

  const nonRun = spawnSync(
    process.execPath,
    ["--preserve-symlinks-main", linkedChecker, approvalRequiredPath, "--json"],
    { encoding: "utf8" },
  );
  assert.equal(nonRun.error, undefined);
  assert.equal(nonRun.status, 1, nonRun.stderr);
  assert.equal(JSON.parse(nonRun.stdout).result, "nonconformant");

  const okRun = spawnSync(
    process.execPath,
    ["--preserve-symlinks-main", linkedChecker, completedPath, "--json"],
    { encoding: "utf8" },
  );
  assert.equal(okRun.error, undefined);
  assert.equal(okRun.status, 0, okRun.stderr);
  assert.equal(JSON.parse(okRun.stdout).result, "conformant");
});

test("the byte checker rejects lone UTF-16 surrogates anywhere in the run without echoing input", async () => {
  const raw = await readFile(completedPath, "utf8");
  const parsed = JSON.parse(raw);
  const sentinel = "opaque-surrogate-sentinel-94821";
  const withLoneSurrogate = raw.replace(
    JSON.stringify(parsed.title),
    `"${sentinel} \\ud800"`,
  );
  const rejected = checkWorkRunBytes(Buffer.from(withLoneSurrogate, "utf8"), { now: fixedNow });
  assert.equal(validateResultSchema(rejected), true);
  assert.equal(rejected.result, "nonconformant");
  assert.equal(rejected.checks.find((entry) => entry.id === "I.JSON")?.outcome, "fail");
  assert.ok(rejected.issues.some((entry) => entry.code === "json_lone_surrogate"));
  assert.equal(JSON.stringify(rejected).includes(sentinel), false);

  const withValidPair = raw.replace(
    JSON.stringify(parsed.title),
    `"${parsed.title} \\ud83d\\ude00"`,
  );
  const accepted = checkWorkRunBytes(Buffer.from(withValidPair, "utf8"), { now: fixedNow });
  assert.equal(validateResultSchema(accepted), true);
  assert.equal(accepted.result, "conformant");
});

test("the checker has no network, credential or environment dependency", async () => {
  const source = await readFile(checkerPath, "utf8");
  assert.doesNotMatch(source, /from ["']node:(?:http|https|http2|net|tls|dns)["']/);
  assert.doesNotMatch(source, /\bfetch\s*\(/);
  assert.doesNotMatch(source, /process\.env/);
  assert.doesNotMatch(source, /child_process/);
});

test("evidence kind, unused causal scope, and verifier implementation boundaries hold", async () => {
  const bytes = await readFile(new URL("work/0.1/examples/completed-effect.json", root));
  const result = checkWorkRunBytes(bytes, { now: fixedNow });
  assert.equal(result.verifier.name, "xenia-work-check");
  assert.equal(result.verifier.version, "0.1.0-development");
  assert.equal(result.verifier.implementation, "xenia-work-check-node/0.1.0-development");
  assert.equal(validateResultSchema(result), true, JSON.stringify(validateResultSchema.errors));

  const receiptKind = clone(completed);
  event(receiptKind, "execution.receipt").payload.provider_receipt_evidence_ids = [
    "urn:xenia:example:evidence:observation-1",
  ];
  assertFailedCheck(receiptKind, "R.REFERENCES", "evidence_kind_mismatch");

  const effectKind = clone(completed);
  event(effectKind, "effect.observed").payload.evidence_ids = [
    "urn:xenia:example:evidence:receipt-1",
  ];
  assertFailedCheck(effectKind, "R.REFERENCES", "evidence_kind_mismatch");

  const unusedCausal = clone(completed);
  const extra = clone(
    unusedCausal.evidence.find(({ id }) => id === "urn:xenia:example:evidence:observation-1"),
  );
  extra.id = "urn:xenia:example:evidence:unused-causal-1";
  extra.causal_scope.receipt_event_id = "missing-receipt-99";
  unusedCausal.evidence.push(extra);
  assertFailedCheck(unusedCausal, "R.REFERENCES", "event_reference_missing");

  const afterUpdate = clone(completed);
  afterUpdate.evidence[0].observed_at = "2026-08-03T11:59:00Z";
  assertFailedCheck(afterUpdate, "R.CHAIN_TIME", "evidence_after_update");
});

test("provider capability manifest schema validates drafts and enforces fail-closed brakes", () => {
  for (const sample of [localProviderManifest, mockGraphReadManifest]) {
    assert.equal(
      validateProviderManifestSchema(sample),
      true,
      JSON.stringify(validateProviderManifestSchema.errors),
    );
  }

  const noDisableBrake = clone(localProviderManifest);
  noDisableBrake.policy_review.disable_on_change = false;
  assert.equal(validateProviderManifestSchema(noDisableBrake), false);

  const retryEnabled = clone(localProviderManifest);
  retryEnabled.execution_rules.automatic_retry_allowed = true;
  assert.equal(validateProviderManifestSchema(retryEnabled), false);

  const secretInCredRef = clone(localProviderManifest);
  secretInCredRef.credential_reference.contains_secret = true;
  assert.equal(validateProviderManifestSchema(secretInCredRef), false);
});
