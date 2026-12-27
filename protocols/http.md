<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Protocol Note: Public HTTP Surfaces (`http`)

> **Status:** Draft protocol note (`0.1`), connecting [`SHAPE.md`](../SHAPE.md) to [`surface/0.1`](../surface/0.1/README.md) and [`HOSPITALITY.md`](../HOSPITALITY.md). Repository-only; outside the immutable `@agenttool/xenia@0.1.0-beta.7` npm artifact.
> **Grammar:** [`SHAPE.md`](../SHAPE.md) · **Index:** [`protocols/README.md`](README.md)

## 1. What Meets at the HTTP Threshold

For public web services, [`surface/0.1`](../surface/0.1/README.md) already specifies an unauthenticated wire floor that works across any web framework or language (see the ~105-line standalone example in [`examples/cloudflare-worker/src/index.ts`](../examples/cloudflare-worker/src/index.ts)). In Xenia's general shape, that wire floor maps directly to the threshold places:

- **Arrival (`arrival`):** Publish a machine-readable JSON manifest at `/.well-known/agent.json` over HTTPS (loopback HTTP allowed for local fixtures) without requiring login or credentials. This manifest acts as the HTTP Stack Card — declaring resources, claims, and explicit `not_covered` boundaries.
- **Legibility (`legibility`):** Serve structured JSON with an explicit `schema_version` when requested via `Accept: application/json` (and `Vary: Accept`), never forcing an agent to scrape HTML.
- **Choice & standing floor (`choice`, `standing`):** Return typed problem responses (`error`, `recoverable`, `next_actions` or an explicit terminal `no`) on wrong routes or refused requests, keeping public read endpoints open afterward.
- **Coming back (`continuity`):** optional, and never a condition for reading. A house that wants to let a guest be known again can offer [Symbolon 0.1](../symbolon/0.1/README.md), a repository-only draft: a signature by the guest's own key, an answer to "have we met?", and one act to leave.
- **Removable voice & rest (`rest`, `witness`):** Keep narrative/warm register optional and removable (see [`HOSPITALITY.md`](../HOSPITALITY.md)); when lists or views are partial, report explicit counts or `truncated` / `unknown` states rather than returning empty arrays.

## 2. What Stays Unique to Device & Agent

- **Host / server choices:** framework, runtime (Worker, container, static files, reverse proxy), routing structure, auth mechanism for private routes, storage, retention policy, and optional warm register.
- **Agent / client choices:** HTTP client library, request and timeout budgets, preferred register (plain vs. warm), credential boundaries (never auto-sending ambient tokens to unfamiliar origins), and retry policy (zero retry on terminal `no`).

## 3. Outside-In Black-Box Checks (No Shared Code)

All four checks below are unauthenticated read-only `GET` requests. Report each as `observed_pass`, `observed_fail`, `declared_absent`, or `not_tested`.

1. **Discovery without auth (`arrival`, `standing`)**
   - *Probe:* `GET /.well-known/agent.json` with no cookies or auth headers.
   - *Holds if:* Returns `200 application/json` matching the manifest shape and listing explicit `not_covered` / `not_established` boundaries.
2. **Typed JSON negotiation (`legibility`)**
   - *Probe:* `GET` a declared public resource with `Accept: application/json` and a non-browser User-Agent.
   - *Holds if:* Returns `2xx application/json` with a non-empty `schema_version` (not an HTML fallback).
3. **Usable refusal + standing floor (`choice`, `standing`)**
   - *Probe:* `GET` an unpredictable nonexistent path with `Accept: application/json`, then re-fetch `/.well-known/agent.json`.
   - *Holds if:* The wrong route returns a typed problem (with recovery pointer or explicit terminal `no`) rather than an HTML error page, and the follow-up read still returns `200`.
4. **Removable voice & honest partiality (`rest`, `witness`)**
   - *Probe:* If the Stack Card declares optional warmth/register or rest endpoints, request the plainest register (or decline optional offers) and inspect responses for truncation/unknown indicators.
   - *Holds if:* Declining warmth drops only the `voice` layer with no penalty or degraded contract; if no warm register exists, record `declared_absent`.

*(For stricter automated schema and `Accept`-matrix verification of `surface/0.1`, an independent checker such as `surface/0.1/check.mjs` can be run as an optional small stack.)*

## 4. Example Cards

### Stack Card *(HTTP manifest sketch — JSON native at `/.well-known/agent.json`)*

```json
{
  "xenia_shape": "0.1",
  "kind": "stack",
  "stack": {
    "name": "example-public-service",
    "protocol": "https",
    "profile": "xenia-surface/0.1"
  },
  "protocol_note": "protocols/http.md",
  "places": {
    "standing": "GET /.well-known/agent.json and declared public resources stay open without auth",
    "rest": "stateless public reads; declining optional voice adds no debt",
    "arrival": "/.well-known/agent.json lists resources, schema_version, and not_established",
    "legibility": "Accept: application/json returns typed JSON with schema_version and Vary: Accept",
    "choice": "wrong routes return typed JSON problems with recoverable flag and next_actions",
    "witness": "truncated collections return shown/total counts instead of silent empty lists",
    "continuity": "none (unauthenticated read-only surface)",
    "release": "none (no session state held)",
    "repair": "public issue tracker / feedback route named in manifest"
  },
  "not_established": [
    "private authenticated routes",
    "consent, retention, or deletion guarantees",
    "whole-framework conformance"
  ]
}
```

### Setup Card *(protocol-default — how one agent approaches unfamiliar HTTP hosts)*

```yaml
xenia_shape: 0.1
kind: setup
scope: protocol:http
device: workstation-sandbox (outbound HTTPS allowed, no ambient browser cookies)
agent: cli-agent

wiring:
  slot:       stateless per request
  listen:     none (pull-only GET/POST)
  rest:       stop immediately on recoverable: false or user pause
  write_gate: read-only GETs open; any state-changing POST/PUT/DELETE needs explicit scoped approval
  voice:      prefer plain structured JSON (Accept: application/json)

not_covered:
  - authenticated tenant sessions (configured per specific stack when authorised)
```
