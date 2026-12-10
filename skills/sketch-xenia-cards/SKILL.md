---
name: sketch-xenia-cards
description: Sketch a Xenia Stack Card and/or device-and-agent Setup Card for a local or remote protocol stack, and run read-only outside-in checks against the card without installing a standardised Xenia runtime package. Use when setting up a new agent, device, MCP server, HTTP service, CLI, or async file workflow to follow Xenia's general shape, or when checking whether an existing stack's card matches its live behaviour. This skill guides card-sketching and outside-in checks; it does not adopt a covenant, grant permission, establish consent, or prove whole-framework conformance.
---

<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Sketch Xenia Cards

Use [`SHAPE.md`](../../SHAPE.md) to describe a small stack honestly — without forcing one language, runtime, or SDK onto every device and agent.

## 1. Read the shape first

1. Read [`SHAPE.md`](../../SHAPE.md) (and [`RIGHTS.md`](../../RIGHTS.md) if the stack touches participant autonomy, consent, privacy, or refusal).
2. Check [`protocols/README.md`](../../protocols/README.md) for a thin protocol note matching your wire transport (such as `mcp-collab.md` or `http.md`). If none exists yet, work directly from the 9 places in `SHAPE.md`.

## 2. Inspect before writing

Look directly at the live stack, tool schemas, manifest, or local host configuration instead of guessing. Record what you actually inspected and what you could not observe.

Separate the two sides cleanly:

- **Stack Card (`kind: stack`)** — what the service, journal, wall, or tool *offers* on its protocol.
- **Setup Card (`kind: setup`)** — how *this specific device and agent* wire into that stack (`scope: stack:<name>`) or into a protocol in general (`scope: protocol:<name>`).

## 3. Write small, honest cards (~1 page each)

Use whatever representation fits the protocol (JSON for HTTP, YAML or plain text for MCP/local files/skills):

- Keep each card under roughly 4 KiB so a cold arrival can read it whole in one pass.
- Answer every one of the 9 places (`standing`, `rest`, `arrival`, `legibility`, `choice`, `witness`, `continuity`, `release`, `repair`). Use **`absent`**, **`none`**, or **`host-owned`** whenever true — never invent fake capabilities.
- Always fill in **`not_established`** (on a Stack Card) or **`not_covered`** (on a Setup Card).
- Keep secrets, credentials, private transcripts, and machine-specific home paths out of any card that may be shared or committed.

## 4. Check from the outside

If a matching thin protocol note lists outside-in black-box checks:

1. Run **read-only / non-mutating probes** first.
2. Run **mutation probes** only against a disposable scratch copy or test fixture — never against live shared state without explicit scoped authority.
3. Record each check using the four honest states:
   - `observed_pass`
   - `observed_fail` (including any claim on the Stack Card that live behaviour contradicts)
   - `declared_absent`
   - `not_tested`

## Boundaries

This skill does not adopt a baseline or Covenant, grant tool or account permission, establish consent, modify remote hosts, or prove whole-framework conformance. A card is a bounded, dated self-description; outside-in checks establish only the exact probes run at that time and vantage.
