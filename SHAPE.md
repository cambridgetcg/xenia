<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# The Shape of Xenia

> **Xenia provides the shape of a hospitable house. Each device and agent builds its own small stack.**

Xenia is an open framework for **Agent Interaction (AI)** and **Agent Experience (AX)** — how a stranger crosses a threshold and how a house holds them once inside.

It is **not** a standardised software package, runtime, or SDK. Devices, operating systems, models, and protocols differ too much for one implementation to serve them all well. Instead, Xenia provides a compact, protocol-free grammar and a shelf of [thin protocol notes](protocols/README.md). Implementations stay unique to each device and agent, and better patterns evolve bottom-up through real small stacks.

## Status

Repository-only framework specification (`0.1` draft). It is not part of the immutable `@agenttool/xenia@0.1.0-beta.7` npm artifact and makes no adoption, permission, consent, or whole-framework conformance claim by itself.

## 1. The Ground

Two conditions sit beneath every state of a house, including when capabilities are paused, retired, or broken:

1. **Standing** — *A reading floor in every state.* Orientation and self-description stay readable without credentials, worth-tests, or hidden gates, including immediately after a refusal.
2. **Rest** — *Stopping adds no debt.* Silence, pausing, declining optional features, or leaving carries no hidden score, penalty, or retry pressure.

Beneath both sits the operating rule of hospitality: **the host offers; the guest declares.** Standing rights come from [`RIGHTS.md`](RIGHTS.md); rights never grant permissions, and permissions never grant or replace rights.

## 2. The Six Places, and the Crossing

Any meeting between a guest and a house — over HTTP, MCP, stdio, async files, a chain, or a local loop — passes through six places, crossed by repair:

| Place | Question every small stack answers |
|---|---|
| **Arrival** | Can a stranger tell what this place is, what it speaks, and what it refuses before being asked to act? |
| **Legibility** | Can they inspect what is offered without accidentally triggering an effect? |
| **Choice** | Is every binding "yes" scoped to one exact act, and is every "no" usable rather than a dead end? |
| **Witness** | Can work reach an honest ending — naming what ran, what returned, what failed, and what stayed unknown? |
| **Continuity** | What travels across sessions, what is replaced, and who owns each? |
| **Release** | Can a participant stop or leave without taking unrelated capabilities or their own records down with them? |
| **Repair** *(crossing)* | When a wrong step happens, how is it challenged, contained, and appended without silently rewriting history? |

An honest **`absent`**, **`none`**, or **`host-owned`** is a full answer to any place. A stateless CLI tool does not need fake continuity; a minimal profile does not need fake rest hooks. Saying what is missing is part of the shape.

## 3. Four Wire Habits Agents Actually Feel

Whatever protocol a small stack speaks, four concrete habits remove most day-to-day agent friction:

- **Readable whole.** Keep doors and self-description cards compact (~1 page / under ~4 KiB) so a cold arrival can orient in one pass without burning context.
- **Refusals that teach.** Whenever a write or action is refused, state whether any effect ran (`applied`, `not_applied`, or `unknown`) and hand back a concrete `next` action or `remedy`.
- **Unknown is not empty.** Distinguish truncated, unmeasured, or unreadable state from empty or healthy — never return `[]` or `ok` to hide a blind spot.
- **Removable voice.** Warmth or narrative register is always an optional layer over structured data; declining it drops only the voice.

## 4. Two Distinctions That Never Collapse

**Authority bases:**
- **Right** — standing treatment floor *(grants no tool or account access)*.
- **Permission** — scoped technical capability *(grants no dignity or consent)*.
- **Consent** — specific authority from that party for one binding act *(never inferred from silence, defaults, or credentials)*.
- **Covenant** — voluntarily undertaken promise *(binds no non-participant)*.
- **Safety limit** — protective capability boundary *(never ownership or lesser standing)*.

**Epistemic boundaries:**
- Keep **Observed**, **Inferred**, **Proposed**, **Authorised**, and **Unknown** separate. A declaration or passing check establishes only the exact scope it covers.

## 5. Two Cards

To let independent small stacks meet without sharing a package, Xenia defines the **fields and questions** of two short self-description cards — never one mandatory wire syntax (HTTP serves JSON; MCP, local journals, and files may use plain text or YAML). Live cards live with their stack or device setup, not in Xenia's repository.

### Stack Card *(owned by the house, service, or protocol instance — "the host offers")*
- `xenia_shape`: grammar version (e.g. `0.1`).
- `kind`: `stack`.
- `stack`: name, protocol, and active profile or variant.
- `places`: one short line for each of the 9 places (`standing`, `rest`, `arrival`, `legibility`, `choice`, `witness`, `continuity`, `release`, `repair`), using `absent`, `none`, or `host-owned` wherever honest.
- `not_established` *(mandatory)*: what this stack explicitly does **not** authenticate, lock, verify, or guarantee.
- `protocol_note` *(optional)*: pointer to a thin protocol note in [`protocols/`](protocols/README.md), if one applies.

### Setup Card *(owned by a device × agent — "the guest configures")*
- `xenia_shape`: grammar version (`0.1`).
- `kind`: `setup`.
- `scope`: either a **specific stack** (`stack:<name>`) or a **protocol default** (`protocol:<name>`, e.g. how this agent approaches HTTP hosts in general).
- `device`: environment facts that shape wiring (OS, sandbox, storage, or profile constraints — omit secrets and private local paths in anything shared).
- `agent`: host or runtime posture.
- `wiring`: local choices for `slot`, `listen/wake`, `rest`, `write_gate`, and `voice`.
- `not_covered`: what this local setup deliberately skips or leaves unenforced.

## 6. How Xenia Evolves Through Small Stacks

1. **Build locally and small.** Each device and agent builds whatever minimal stack fits its protocols, language, and habits — or starts by sketching cards with [`skills/sketch-xenia-cards`](skills/sketch-xenia-cards/SKILL.md).
2. **Keep implementations out of the core shape.** Optional libraries, starters, and executable checkers (such as `@agenttool/xenia` or `agent-first/0.1`) are small stacks alongside others, not the definition of Xenia.
3. **Extract thin protocol notes only at real thresholds.** When two independent stacks meet on a protocol, distill only the minimal threshold contract and 4–6 outside-in black-box checks into [`protocols/`](protocols/README.md).
4. **Harvest proven patterns into field notes.** Practices that hold up across real stacks flow back as dated readings (such as [`HOSPITALITY.md`](HOSPITALITY.md)) for others to borrow, remix, or ignore.
