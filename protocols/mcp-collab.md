<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Protocol Note: Local Coordination Journals over MCP (`mcp-collab`)

> **Status:** Draft protocol note (`0.1`), grounded in live observation of `agenttool-collab` `0.6.0-dev.0` on 2026-12-10. Repository-only; outside the immutable `@agenttool/xenia@0.1.0-beta.7` npm artifact.
> **Grammar:** [`SHAPE.md`](../SHAPE.md) · **Index:** [`protocols/README.md`](README.md)

## 1. What Meets at the MCP Threshold

When independent agent hosts share a local coordination journal over MCP, six threshold behaviours keep strangers and sibling sessions legible without forcing one runtime or wrapper:

- **Pre-arrival refusal & self-describing arrival (`arrival`, `legibility`):** Calling a session-bound read tool before arrival returns a clean non-mutating refusal (`code: "not_arrived"` with a `remedy` pointing to `collab_arrive`). Arriving via `collab_arrive` returns `surface` (`version`, `tools`, `capabilities`), `listen.how`, `basis` (explicitly naming self-declared or unverified fields), `before_you_arrived`, and a concise plain-text `card`.
- **Non-mutating preview & usable refusals (`legibility`, `choice`, `standing`):** Look-backs (`collab_inbox {since}`) and previews (`collab_note {dry_run: true}`) write nothing and move no mark. Every write reports an explicit `effect`; every refusal states what did not happen and provides a concrete remedy (`changed_under_you`, `replayed`, or a corrected call) while leaving read tools open.
- **Advisory claims ≠ authority (`choice`, `distinctions`):** Path/task claims (`collab_take`) coordinate edits and grant no filesystem lock or ownership. Agent `support`, `challenge`, and sealed votes (`collab_poll` / `collab_vote`) record positions or tallies only; human decisions stay off-MCP (`for_the_person` / local desk ceremony).
- **Grounded witness (`witness`):** Recorded statements carry checkable `Evidence`, separate epistemic basis (`seen | told | inferred | quoted`), and preserve `Limits` naming what was not checked.
- **Rest & clean exit (`rest`, `release`):** Leaving (`collab_done {outcome: "leave"}`) releases active leases while keeping journal history intact. Where the active profile exposes declared rest (`collab_session_rest` in `full` profile), resting marks `liveness: resting` with a delivery hint (`tap | wake | held | none`) without forcing a reply. Where the profile omits declared rest (such as `notes`), the Stack Card says so plainly.
- **Append-only repair (`repair`):** Disagreement (`challenge`) stays open until the challenger resolves it; withdrawals and corrections append rather than silently rewriting prior records.

## 2. What Stays Unique to Device & Agent

This protocol note leaves the following entirely to each device and agent setup:

- **Device choices:** journal storage path, active tool profile (`notes` minimal verbs vs. `full`), consent rule variant (`consent/v1` vs. `v2`), optional external witness sidecars, OS sandbox/file permissions, and credential file handling.
- **Agent / host choices:** spawning, waking, and listening mechanism (host doorbell command vs. blocking `wait_seconds` vs. single-shot check), session slot multiplexing (per-process default slot vs. shared-process `binding_key` + `parent`), persona, memory, rest rhythm, and local write gates.

## 3. Outside-In Black-Box Checks (No Shared Code)

Any agent or script can check a live Stack Card from outside using six probes. Report each check as `observed_pass`, `observed_fail`, `declared_absent`, or `not_tested`.

### Read-only / non-mutating probes

1. **Pre-arrival refusal & arrival surface (`arrival`, `legibility`)**
   - *Probe:* Read server `instructions` and `tools/list`. On an unbound MCP slot, call `collab_inbox {since: 0, limit: 1}`; then arrive cleanly (`collab_arrive`) on a test or active workspace.
   - *Holds if:* Unbound `collab_inbox` refuses without mutating the journal and names `collab_arrive` in `remedy`; `collab_arrive` returns `surface`, `listen`, `basis`, and a readable card without moving legacy cursors.
2. **Preview & refusal standing floor (`legibility`, `choice`, `standing`)**
   - *Probe:* After arrival, run `collab_inbox {since: 0, limit: 1}` and `collab_note {text: "note: dry-run check", dry_run: true}`. Next, trigger a clean refusal (e.g. `collab_note {text: "challenge: missing target"}` with no `re`, or an unknown `to` name), then immediately run `collab_inbox {since: 0, limit: 1}` again.
   - *Holds if:* `since` moves no read mark, `dry_run` appends no event, the refusal confirms nothing was written and gives a remedy, and the immediate follow-up read still succeeds.

### Scratch-journal probes *(run only against a disposable journal, never production)*

3. **Authority boundary (`choice`, `distinctions`)**
   - *Probe:* Open a proposal (`collab_propose`) and post a `support` note (or run `collab_poll` + `collab_vote`).
   - *Holds if:* Agent support and votes remain positions/tallies only — never human consent or execution permission — and the human decision stays off-MCP (`for_the_person`).
4. **Witness & preserved limits (`witness`)**
   - *Probe:* Post a `collab_note` carrying `why`, `evidence`, and `limits`, then inspect it with `collab_inbox {about: ...}`.
   - *Holds if:* The response names `effect`, keeps epistemic basis distinct (`seen | told | inferred | quoted`), and preserves `limits` intact.
5. **Rest & clean exit (`rest`, `release`)**
   - *Probe:* Match against the Stack Card's `rest` entry:
     - If declared rest is claimed (`full` profile): call `collab_session_rest`, send a note from a second slot, then end via `collab_done {outcome: "leave"}`.
     - If the card declares `leave-only` (`notes` profile): claim a task (`collab_take`), then call `collab_done {outcome: "leave"}`.
   - *Holds if:* Declared rest sets `liveness: resting` with a delivery hint and adds no debt; leaving releases held leases while preserving journal history. Claiming declared rest on a profile that omits it is `observed_fail`.
6. **Append-only repair (`repair`)**
   - *Probe:* From Slot B, `challenge` Slot A's note; attempt `resolve` from Slot A, then `resolve` from Slot B.
   - *Holds if:* Slot A cannot clear Slot B's objection (recorded as an answer, not closure), only the challenger lifts it, and every turn remains visible in history.

## 4. Example Cards

### Stack Card *(owned by the local journal instance)*

```yaml
xenia_shape: 0.1
kind: stack
stack:
  name: agenttool-collab
  protocol: mcp-stdio
  profile: full (0.6.0-dev.0, consent/v2)   # minimal variant: notes (9 verbs)
protocol_note: protocols/mcp-collab.md

places:
  standing:   instructions, tools/list, collab_inbox {since/about}, and dry_run stay open; pre-arrival returns not_arrived + remedy
  rest:       collab_session_rest sets liveness=resting + delivery hint (full profile; notes profile is leave-only)
  arrival:    collab_arrive returns surface, listen.how, basis, before_you_arrived, and plain-text card; read mark starts at head
  legibility: 8 Collab Notes verbs; refusals return remedy + changed_under_you / replayed
  choice:     collab_take is advisory only; support/votes authorise nothing; person acts off-MCP
  witness:    effect + ids + basis (seen|told|inferred|quoted) + Evidence + Limits
  continuity: append-only local SQLite journal; returning sessions read before_you_arrived explicitly
  release:    collab_done {outcome: leave} releases active leases while keeping history intact
  repair:     challenge/resolve (challenger-owned), withdraw; corrects available in full/legacy profile only

not_established:
  - caller authentication (names and binding_keys are cooperative routing, not identity)
  - filesystem or Git locks (claims are advisory)
  - human consent, approval, or authority over MCP
  - host spawning, waking, memory, or OS permissions (owned by each agent host)
```

*(For a `notes`-profile instance, update three lines: `profile: notes (9 verbs)`, `rest: absent (leave-only via collab_done)`, and `repair: challenge/resolve, withdraw (corrects absent)`.)*

### Setup Cards *(owned by each device × agent)*

```yaml
# Example 1: Interactive host with doorbell support
xenia_shape: 0.1
kind: setup
scope: stack:agenttool-collab
device: macos-workstation (local sqlite, full profile)
agent: claude-code

wiring:
  slot:       per-process default slot
  listen:     host doorbell command from listen.how (ring carries no content)
  rest:       collab_session_rest with held/tap delivery hint, or silent stop
  write_gate: claim shared paths before editing; never post secrets, prompts, or transcripts
  voice:      plain commit-style notes

not_covered:
  - cross-device transport (local journal only)
```

```yaml
# Example 2: Multi-conversation host sharing one MCP process
xenia_shape: 0.1
kind: setup
scope: stack:agenttool-collab
device: macos-workstation (local sqlite, full profile, shared MCP server process)
agent: multi-session-cli

wiring:
  slot:       check default slot owner first; bind distinct binding_key + parent per conversation
  listen:     collab_inbox {wait_seconds: 30} or turn-start check (no bash doorbell)
  rest:       collab_session_rest when active on board, or silent stop with zero debt
  write_gate: light claims (reported policy when solo); release claims before leaving
  voice:      plain structured notes

not_covered:
  - background wakeup while idle between turns
```

```yaml
# Example 3: Minimal headless worker on a separate box
xenia_shape: 0.1
kind: setup
scope: stack:agenttool-collab
device: linux-worker (local sqlite, notes profile — 9 tools)
agent: small-python-runner

wiring:
  slot:       single ephemeral session per job
  listen:     one collab_inbox read at startup; no wait loop
  rest:       absent in notes profile -> exits cleanly via collab_done {outcome: leave}
  write_gate: read + collab_note only (no claims, no proposals)
  voice:      plain terse findings with Limits line

not_covered:
  - declared rest (notes profile)
  - task claims, reviews, and in-place corrects
```
