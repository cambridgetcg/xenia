// SPDX-License-Identifier: MPL-2.0
// Writes vectors.json. The keys are published test keys (RFC 9421 B.1.4 and RFC 8037 A.1): never use them.
import { writeFileSync } from "node:fs";
import { sign, thumbprint } from "./symbolon.mjs";

export const FIRST = { kty: "OKP", crv: "Ed25519", x: "JrQLj5P_89iXES9-vFgrIy29clF9CC_oPPsw3c5D0bs", d: "n4Ni-HpISpVObnQMW0wOhCKROaIKqKtW_2ZYb2p9KcU" };
export const SECOND = { kty: "OKP", crv: "Ed25519", x: "11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo", d: "nWGxne_9WmC6hEr0kuwsxERJxWl7MmkZcDusAxyuf2A" };
const origin = "https://house.example", url = `${origin}/symbolon`, now = 1798329600;       // 2026-12-27T00:00:00Z
const print1 = await thumbprint(FIRST), print2 = await thumbprint(SECOND);
const urn = p => `urn:ietf:params:oauth:jwk-thumbprint:sha-256:${p}`;
const at = (n, more) => ({ now, nonce: `vector-${String(n).padStart(9, "0")}`, ...more });
const meet = '{"act":"meet"}';

const visit = { method: "GET", url }, act = { method: "POST", url, body: meet };
const signedVisit = await sign(visit, { key: FIRST, ...at(1) });
const signedAct = await sign(act, { key: FIRST, ...at(2) });
const signedPair = await sign({ method: "POST", url, body: '{"act":"replace"}' }, { key: FIRST, also: SECOND, ...at(3) });
const address = "https://keys.example/agents/1/keys";
const signedByAddress = await sign(visit, { key: FIRST, address, ...at(4) });
const query = { method: "GET", url: `${origin}/rooms?with=tea&seats=2` };
const signedQuery = await sign(query, { key: FIRST, ...at(5) });
const draft = "https://www.ietf.org/archive/id/draft-ietf-webbotauth-httpsig-protocol-01.txt";
const draftDirectory = "https://signature-agent.test/.well-known/http-message-signatures-directory";
const key = p => ({ form: "key", id: urn(p), thumbprint: p, binds: "request" });

const holds = [
  { name: "stranger", why: "no signature is a complete answer", request: visit, now, expect: { guests: [] } },
  { name: "visit", request: { ...visit, headers: signedVisit }, now, expect: { guests: [{ label: "sig", ...key(print1) }] } },
  { name: "act", request: { ...act, headers: signedAct }, now, expect: { guests: [{ label: "sig", ...key(print1) }] } },
  { name: "replace", request: { method: "POST", url, body: '{"act":"replace"}', headers: signedPair }, now, expect: { guests: [{ label: "sig", ...key(print1) }, { label: "next", ...key(print2) }] } },
  { name: "query", request: { ...query, headers: signedQuery }, now, expect: { guests: [{ label: "sig", ...key(print1) }] } },
  { name: "address", request: { ...visit, headers: signedByAddress }, now, directory: { [address]: { keys: [{ kty: "OKP", crv: "Ed25519", x: FIRST.x }] } },
    expect: { guests: [{ label: "sig", form: "address", id: address, thumbprint: print1, binds: "request" }] } },
  { name: "other-tag", why: "a signature made for something else is left alone", request: { ...visit, headers: { ...signedVisit, "signature-input": signedVisit["signature-input"].replace("xenia-symbolon", "something-else") } }, now, expect: { guests: [] } },
  { name: "web-bot-auth-draft-E.2.2", source: draft, why: "the older header form that deployed signers still send; covers the host only", origin: "https://example.com", now: 1735689700,
    request: { method: "GET", url: "https://example.com/path/to/resource", headers: {
      "signature-agent": '"https://signature-agent.test"',
      "signature-input": 'sig2=("@authority" "signature-agent");created=1735689600;keyid="poqkLGiymh_W0uP6PZFw-dvez3QJT5SolqXBCW38r0U";alg="ed25519";expires=1735693200;nonce="e8N7S2MFd/qrd6T2R3tdfAuuANngKI7LFtKYI/vowzk4lAZYadIX6wW25MwG7DCT9RUKAJ0qVkU0mEeLElW1qg==";tag="web-bot-auth"',
      signature: "sig2=:jdq0SqOwHdyHr9+r5jw3iYZH6aNGKijYp/EstF4RQTQdi5N5YYKrD+mCT1HA1nZDsi6nJKuHxUi/5Syp3rLWBA==:",
    } }, directory: { [draftDirectory]: { keys: [{ kty: "OKP", crv: "Ed25519", x: FIRST.x }] } },
    expect: { guests: [{ label: "sig2", form: "address", id: draftDirectory, thumbprint: "poqkLGiymh_W0uP6PZFw-dvez3QJT5SolqXBCW38r0U", binds: "host" }] } },
];

const edit = (headers, change) => ({ ...headers, ...change(headers) });
const swap = (name, from, to) => h => { if (!h[name].includes(from)) throw new Error(`${name} lacks ${from}`); return { [name]: h[name].replace(from, to) }; };
const drop = name => h => { const { [name]: _, ...rest } = h; return Object.fromEntries(Object.keys(h).map(k => [k, rest[k]])); };
const refused = (name, code, request, more = {}) => ({ name, request, now, expect: { refused: code }, ...more });
const v = (change, base = visit, headers = signedVisit) => ({ ...base, headers: JSON.parse(JSON.stringify(edit(headers, change))) });
const long = await sign(visit, { key: FIRST, ...at(6), seconds: 301 });
const shortNonce = await sign(visit, { key: FIRST, now, nonce: "short" });
const b64 = raw => Buffer.from(raw).toString("base64url");
const smallOrder = b64([1, ...Array(31).fill(0)]), notCanonical = b64([0xf0, ...Array(30).fill(0xff), 0x7f]);

const refusals = [
  { name: "web-bot-auth-draft-E.2.1", source: draft, why: "a sound signature by the draft's own test, but it lives for a century", origin: "https://example.com", now: 1735689700,
    request: { method: "GET", url: "https://example.com/path/to/resource", headers: {
      "signature-agent": 'sig2="https://signature-agent.test"',
      "signature-input": 'sig2=("@authority" "signature-agent";key="sig2");created=1735689600;keyid="poqkLGiymh_W0uP6PZFw-dvez3QJT5SolqXBCW38r0U";alg="ed25519";expires=4889289600;nonce="n9p433xm+NJ3ph3upfBIGmsuwHw387YV7Q/F+6BSpGCVjYCqQw6rznNA8PVVLySrAWsv0hQtFioQb6E1YsauiA==";tag="web-bot-auth"',
      signature: "sig2=:CGokAoY/FrPpyuzTe1Fb2kLTAH9Idw6qSFd1+D77r1firsMRCxeuLu5e6O+ek3zQgDMAzjiXtLVfqE00xnABCQ==:",
    } }, directory: { [draftDirectory]: { keys: [{ kty: "OKP", crv: "Ed25519", x: FIRST.x }] } }, expect: { refused: "bad_window" } },
  refused("another-house", "not_yours", { ...visit, headers: signedVisit }, { origin: "https://other.example", why: "the house checks against its own name" }),
  refused("another-method", "not_yours", { method: "HEAD", url, headers: signedVisit }),
  refused("another-page", "not_yours", { method: "GET", url: `${origin}/symbolon?x=1`, headers: signedVisit }),
  refused("another-body", "wrong_body", { ...act, body: '{"act":"leave"}', headers: signedAct }),
  refused("body-and-digest-changed", "not_yours", { ...act, body: '{"act":"leave"}', headers: { ...signedAct, "content-digest": (await sign({ ...act, body: '{"act":"leave"}' }, { key: FIRST, ...at(7) }))["content-digest"] } }),
  refused("body-not-covered", "too_loose", { method: "GET", url, body: "hello", headers: signedVisit }),
  refused("expired", "expired", { ...visit, headers: signedVisit }, { now: now + 60 }),
  refused("too-early", "from_the_future", { ...visit, headers: signedVisit }, { now: now - 31 }),
  refused("too-long", "bad_window", { ...visit, headers: long }),
  refused("short-nonce", "no_nonce", { ...visit, headers: shortNonce }),
  refused("no-signature-input", "incomplete", v(drop("signature-input"))),
  refused("no-signature", "incomplete", v(drop("signature"))),
  refused("other-label", "incomplete", v(swap("signature", "sig=", "sib="))),
  refused("key-swapped", "not_yours", v(swap("signature-key", FIRST.x, SECOND.x))),
  refused("small-order-key", "bad_key", v(swap("signature-key", FIRST.x, smallOrder))),
  refused("key-not-canonical", "bad_key", v(swap("signature-key", FIRST.x, notCanonical))),
  refused("key-with-kid", "unsupported_key", v(swap("signature-key", ';alg="Ed25519"', ';alg="Ed25519";kid="me"'))),
  refused("vague-alg", "unsupported_key", v(swap("signature-key", 'alg="Ed25519"', 'alg="EdDSA"'))),
  refused("other-scheme", "unsupported_scheme", v(swap("signature-key", "hwk", "jwt"))),
  refused("key-not-covered", "key_not_covered", v(swap("signature-input", ' "signature-key")', ")"))),
  refused("method-not-covered", "too_loose", v(swap("signature-input", '"@method" ', ""))),
  refused("covered-twice", "bad_header", v(swap("signature-input", '"@method" ', '"@method" "@method" '))),
  refused("covers-what-is-missing", "missing_component", v(swap("signature-input", '"@method" ', '"@method" "x-tea" '))),
  refused("label-twice", "bad_header", v(h => ({ "signature-key": `${h["signature-key"]}, ${h["signature-key"]}` }))),
  refused("wrong-keyid", "wrong_keyid", v(swap("signature-input", ";tag=", `;keyid="${print2}";tag=`))),
  refused("address-not-accepted", "address_not_accepted", { ...visit, headers: signedByAddress }),
  refused("address-without-the-key", "key_not_listed", { ...visit, headers: signedByAddress }, { directory: { [address]: { keys: [{ kty: "OKP", crv: "Ed25519", x: SECOND.x }] } } }),
  refused("address-swapped", "not_yours", v(swap("signature-agent", "/agents/1/", "/agents/2/"), visit, signedByAddress), { directory: { "https://keys.example/agents/2/keys": { keys: [{ kty: "OKP", crv: "Ed25519", x: FIRST.x }] } } }),
];

writeFileSync(new URL("vectors.json", import.meta.url), JSON.stringify({
  schema_version: "xenia.symbolon.vectors/0.1",
  read_me: "Each case is one request as it reaches a house. `origin` is the house's own origin (https://house.example unless given), `now` its clock in Unix seconds, `directory` what each address answers with. `expect` lists who signed, or the refusal code. The keys are published test keys; never use them for anything.",
  test_keys: { first: { ...FIRST, thumbprint: print1, source: "RFC 9421 B.1.4" }, second: { ...SECOND, thumbprint: print2, source: "RFC 8037 A.1" } },
  holds, refusals,
}, null, 2) + "\n");
console.log(`${holds.length} that hold, ${refusals.length} refusals`);
