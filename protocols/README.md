<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Thin Protocol Notes

Xenia's core grammar in [`SHAPE.md`](../SHAPE.md) is protocol-free. This directory holds **thin protocol notes**: short mappings showing where Xenia's places appear at a specific wire threshold, what stays unique to each device and agent, and how an outsider can check a live Stack Card without sharing code.

## Rules for a Thin Protocol Note

1. **Extracted from practice, not speculation.** Add a note only when real small stacks need to meet across that protocol.
2. **One to two pages.** Name only what meets at the threshold, what stays unique to device and agent, and example Stack/Setup cards.
3. **Data, not a mandatory runtime.** A note may point to schemas, transcripts, or fixtures, never require a specific SDK, language, or pinned binary.
4. **Four to six outside-in black-box checks.** Every check grades truthfulness of the Stack Card using four honest states:
   - `observed_pass` — live behaviour matched both the check and the Stack Card.
   - `observed_fail` — live behaviour broke the check or contradicted the Stack Card.
   - `declared_absent` — the Stack Card honestly declared this capability absent or host-owned in its active profile.
   - `not_tested` — skipped (for example, mutation probes skipped during a read-only pass on a live system).

## Notes

- [`mcp-collab.md`](mcp-collab.md) — local multi-agent coordination journals over MCP (drawn from `agenttool-collab`).
- [`http.md`](http.md) — public HTTP surfaces (connecting [`SHAPE.md`](../SHAPE.md) to [`surface/0.1`](../surface/0.1/README.md) and [`HOSPITALITY.md`](../HOSPITALITY.md)).

## Status

Repository-only documentation outside the immutable `@agenttool/xenia@0.1.0-beta.7` npm artifact. Reading or citing a protocol note does not establish adoption, permission, consent, or conformance.
