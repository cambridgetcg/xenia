// SPDX-License-Identifier: MPL-2.0
// Writes vectors.json. Every refusal but the few marked `unsigned_change` is signed again after the change,
// so the signature itself is sound and only the named rule can refuse it. The signing here is written out
// by hand and doesn't use symbolon.mjs, so the two check each other.
// The keys are published test keys (RFC 9421 B.1.4 and RFC 8037 A.1). Never use them for anything.
import { createHash, createPrivateKey, sign as signBytes } from "node:crypto";
import { realpathSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const FIRST = { kty: "OKP", crv: "Ed25519", x: "JrQLj5P_89iXES9-vFgrIy29clF9CC_oPPsw3c5D0bs", d: "n4Ni-HpISpVObnQMW0wOhCKROaIKqKtW_2ZYb2p9KcU" };
const SECOND = { kty: "OKP", crv: "Ed25519", x: "11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo", d: "nWGxne_9WmC6hEr0kuwsxERJxWl7MmkZcDusAxyuf2A" };
const print = ({ x }) => createHash("sha256").update(`{"crv":"Ed25519","kty":"OKP","x":"${x}"}`).digest("base64url");
const urn = key => `urn:ietf:params:oauth:jwk-thumbprint:sha-256:${print(key)}`;
const digest = body => `sha-256=:${createHash("sha256").update(body).digest("base64")}:`;
const ed25519 = (key, bytes) => signBytes(null, Buffer.from(bytes), createPrivateKey({ key, format: "jwk" })).toString("base64");
const hwk = (key, label = "sig", end = ';alg="Ed25519"') => `${label}=hwk;kty="OKP";crv="Ed25519";x="${key.x}"${end}`;

const house = "https://house.example", url = `${house}/symbolon`, now = 1798329600;       // 2026-12-27T00:00:00Z
const address = "https://keys.example/agents/1/keys";
const listed = (...keys) => ({ [address]: { keys: keys.map(({ kty, crv, x }) => ({ kty, crv, x })) } });

/** One request, signed by hand. `cover` is what the signature says it covers; `as` gives the value to sign for a component. */
let count = 0;
function made({ method = "GET", target = url, body, headers = {}, signers = [["sig", FIRST]], cover, created = now, expires = created + 60, nonce, params, tag = "xenia-symbolon", as = {}, forge } = {}) {
  const serial = String(++count).padStart(9, "0");
  const all = { ...(body === undefined ? {} : { "content-digest": digest(body) }), "signature-key": signers.map(([label, key]) => hwk(key, label)).join(", "), ...headers };
  for (const k of Object.keys(all)) if (all[k] === null) delete all[k];
  const inputs = [], signatures = [];
  for (const [label, key] of signers) {
    const covered = cover ?? ['"@method"', '"@target-uri"', ...(body === undefined ? [] : ['"content-digest"']), '"signature-key"'];
    const values = { '"@method"': method, '"@target-uri"': target, '"@authority"': new URL(target).host, '"@path"': new URL(target).pathname, '"@query"': new URL(target).search || "?",
      [`"signature-agent";key="${label}"`]: all["signature-agent"]?.replace(/^[a-z0-9]+=/, ""), ...Object.fromEntries(Object.entries(all).map(([k, v]) => [`"${k}"`, v])), ...as };
    const tail = params ?? `;created=${created};expires=${expires};nonce="${nonce ?? `vector-${serial}`}";tag="${tag}"`;
    const list = `(${covered.join(" ")})${tail}`;
    const base = [...covered.map(c => `${c}: ${values[c]}`), `"@signature-params": ${list}`].join("\n");
    inputs.push(`${label}=${list}`); signatures.push(`${label}=:${forge ?? ed25519(key, base)}:`);
  }
  return { method, url: target, ...(body === undefined ? {} : { body }), headers: { ...all, "signature-input": inputs.join(", "), signature: signatures.join(", ") } };
}
const byAddress = (more = {}) => made({ headers: { "signature-key": null, "signature-agent": `sig="${address}"` }, cover: ['"@method"', '"@target-uri"', '"signature-agent";key="sig"'], tag: "web-bot-auth",
  params: `;created=${now};expires=${now + 60};nonce="vector-by-address";keyid="${print(FIRST)}";alg="ed25519";tag="web-bot-auth"`, ...more });

const guest = (key, more = {}) => ({ label: "sig", form: "key", id: urn(key), thumbprint: print(key), binds: "request", ...more });
const holds = [], refusals = [];
const hold = (name, request, guests, more = {}) => holds.push({ name, request, now, ...more, expect: { guests } });
const refuse = (name, code, request, more = {}) => refusals.push({ name, request, now, ...more, expect: { refused: code } });
const meet = '{"act":"meet"}', twice = [["sig", FIRST], ["next", SECOND]];

const visit = made();
hold("stranger", { method: "GET", url }, [], { why: "no signature is a complete answer" });
hold("visit", visit, [guest(FIRST)]);
hold("act", made({ method: "POST", body: meet }), [guest(FIRST)]);
hold("replace", made({ method: "POST", body: '{"act":"replace"}', signers: twice }), [guest(FIRST), guest(SECOND, { label: "next" })]);
hold("with-a-query", made({ target: `${house}/rooms?with=tea&seats=2` }), [guest(FIRST)]);
hold("covers-more", made({ headers: { "x-tea": "oolong" }, cover: ['"@method"', '"@target-uri"', '"x-tea"', '"signature-key"'] }), [guest(FIRST)]);
hold("last-second", visit, [guest(FIRST)], { now: now + 59 });
hold("address", byAddress(), [guest(FIRST, { form: "address", id: address })], { directory: listed(FIRST) });
hold("address-not-looked-up", byAddress(), [], { why: "this house looks no address up, so to it this is a stranger" });
hold("key-beside-address", (() => { const a = made(), b = byAddress({ headers: { "signature-key": null, "signature-agent": `web="${address}"` }, signers: [["web", FIRST]], cover: ['"@method"', '"@target-uri"', '"signature-agent";key="web"'] });
  return { ...a, headers: { ...a.headers, ...Object.fromEntries(["signature-input", "signature"].map(h => [h, `${a.headers[h]}, ${b.headers[h]}`])), "signature-agent": b.headers["signature-agent"] } }; })(),
  [guest(FIRST)], { directory: {}, why: "a bare key is enough; the address beside it is left alone" });
hold("other-tag", made({ tag: "something-else" }), [], { why: "a signature made for something else is left alone" });
hold("other-program", { method: "GET", url, headers: { signature: 'keyId="abc",algorithm="rsa-sha256",signature="c2ln"' } }, [], { why: "an older, unrelated use of the same header name" });
hold("unknown-values-elsewhere", (() => { const r = made(); return { ...r, headers: { ...r.headers, "signature-input": `other=("@path");q=0.5;at=@1798329600;name=%"caf%c3%a9";tag="x", ${r.headers["signature-input"]}`, signature: `other=:AA==:, ${r.headers.signature}` } }; })(), [guest(FIRST)], { why: "what others put beside ours doesn't spoil it" });
hold("doubles-elsewhere", (() => { const r = made(); return { ...r, headers: { ...r.headers, "signature-input": `other=("@path");a=1;a=2, other=("@path");tag="y", ${r.headers["signature-input"]}`, signature: `other=:AA==:, other=:AQ==:, ${r.headers.signature}` } }; })(), [guest(FIRST)], { why: "the last one wins for others, as RFC 9651 says; only what is ours must be said once" });
hold("a-parameter-not-used-here", made({ params: `;created=${now};expires=${now + 60};nonce="vector-extra-param";weight=1.0;tag="xenia-symbolon"` }), [guest(FIRST)], { why: "covered by the signature and written back as RFC 9651 writes it" });
hold("tag-as-a-token", made({ params: `;created=${now};expires=${now + 60};nonce="vector-token-tag";tag=xenia-symbolon` }), [], { why: "RFC 9421 makes tag a string, so this isn't one of our tags" });
hold("stranger-with-an-odd-url", { method: "GET", url: "//symbolon?" }, [], { why: "nobody signed, so there is nothing to refuse" });
const draft = "https://www.ietf.org/archive/id/draft-ietf-webbotauth-httpsig-protocol-01.txt", directory = "https://signature-agent.test/.well-known/http-message-signatures-directory";
const fromDraft = (agent, input, signature) => ({ method: "GET", url: "https://example.com/path/to/resource", headers: { "signature-agent": agent, "signature-input": input, signature } });
const draftCase = { source: draft, origin: "https://example.com", now: 1735689700, directory: { [directory]: { keys: [{ kty: "OKP", crv: "Ed25519", x: FIRST.x }] } } };
hold("web-bot-auth-draft-E.2.2", fromDraft('"https://signature-agent.test"',
  'sig2=("@authority" "signature-agent");created=1735689600;keyid="poqkLGiymh_W0uP6PZFw-dvez3QJT5SolqXBCW38r0U";alg="ed25519";expires=1735693200;nonce="e8N7S2MFd/qrd6T2R3tdfAuuANngKI7LFtKYI/vowzk4lAZYadIX6wW25MwG7DCT9RUKAJ0qVkU0mEeLElW1qg==";tag="web-bot-auth"',
  "sig2=:jdq0SqOwHdyHr9+r5jw3iYZH6aNGKijYp/EstF4RQTQdi5N5YYKrD+mCT1HA1nZDsi6nJKuHxUi/5Syp3rLWBA==:"),
  [{ label: "sig2", form: "address", id: directory, thumbprint: print(FIRST), binds: "host" }], { ...draftCase, why: "the older header form; it covers the host only" });

const sent = (change, base = visit) => ({ ...base, ...change }), act = made({ method: "POST", body: meet });
const unsigned = { unsigned_change: true };
refuse("web-bot-auth-draft-E.2.1", "bad_window", fromDraft('sig2="https://signature-agent.test"',
  'sig2=("@authority" "signature-agent";key="sig2");created=1735689600;keyid="poqkLGiymh_W0uP6PZFw-dvez3QJT5SolqXBCW38r0U";alg="ed25519";expires=4889289600;nonce="n9p433xm+NJ3ph3upfBIGmsuwHw387YV7Q/F+6BSpGCVjYCqQw6rznNA8PVVLySrAWsv0hQtFioQb6E1YsauiA==";tag="web-bot-auth"',
  "sig2=:CGokAoY/FrPpyuzTe1Fb2kLTAH9Idw6qSFd1+D77r1firsMRCxeuLu5e6O+ek3zQgDMAzjiXtLVfqE00xnABCQ==:"), { ...draftCase, why: "sound by the draft's own test, but made for a century" });
refuse("another-house", "not_yours", { ...made({ target: "https://other.example/symbolon" }), url: "/symbolon" }, { why: "it was signed for other.example and arrives here" });
refuse("another-method", "not_yours", sent({ method: "HEAD" }), unsigned);
refuse("another-page", "not_yours", sent({ url: `${url}?x=1` }), unsigned);
refuse("another-body", "wrong_body", sent({ body: '{"act":"leave"}' }, act), unsigned);
refuse("another-body-and-digest", "not_yours", { ...act, body: '{"act":"leave"}', headers: { ...act.headers, "content-digest": digest('{"act":"leave"}') } }, unsigned);
refuse("another-key", "not_yours", { ...visit, headers: { ...visit.headers, "signature-key": hwk(SECOND) } }, unsigned);
refuse("two-slashes", "unclear_url", sent({ url: "//symbolon" }), { ...unsigned, why: "another program may read this as another page" });
refuse("dot-segments", "unclear_url", sent({ url: "/a/%2e%2e/symbolon" }), unsigned);
refuse("another-host-in-the-target", "unclear_url", sent({ url: "https://other.example/symbolon" }), unsigned);
refuse("body-not-covered", "too_loose", { ...made(), body: "hello" });
refuse("two-digests", "wrong_body", made({ method: "POST", body: meet, headers: { "content-digest": `${digest(meet)}, sha-512=:AA==:` } }), { why: "content-digest holds one sha-256 and nothing else" });
refuse("expired", "expired", visit, { now: now + 60, why: "the second named by expires is already too late" });
refuse("too-early", "from_the_future", visit, { now: now - 31 });
refuse("too-long", "bad_window", made({ expires: now + 301 }));
refuse("backwards", "bad_window", made({ created: now, expires: now }));
refuse("no-window", "bad_window", made({ params: `;created=${now};nonce="vector-no-window";tag="xenia-symbolon"` }));
refuse("short-nonce", "no_nonce", made({ nonce: "fifteen-letters" }));
refuse("long-nonce", "too_much", made({ nonce: "n".repeat(129) }));
refuse("no-signature", "incomplete", { ...visit, headers: { ...visit.headers, signature: 'sib=:AA==:' } }, unsigned);
refuse("three-signatures", "too_much", made({ signers: [["sig", FIRST], ["next", SECOND], ["more", FIRST]] }));
refuse("parameter-twice", "bad_header", made({ params: `;created=${now};created=${now};expires=${now + 60};nonce="vector-param-twice";tag="xenia-symbolon"` }));
refuse("host-only-key", "too_loose", made({ cover: ['"@authority"', '"signature-key"'] }), { why: "the bare-key form always covers the exact request" });
refuse("no-target", "no_audience", made({ cover: ['"@method"', '"signature-key"'] }));
refuse("path-is-not-enough", "too_loose", made({ cover: ['"@method"', '"@authority"', '"@path"', '"@query"', '"signature-key"'] }), { why: "@target-uri says it in one line" });
refuse("key-not-covered", "key_not_covered", made({ cover: ['"@method"', '"@target-uri"'] }));
refuse("covered-twice", "bad_header", made({ cover: ['"@method"', '"@method"', '"@target-uri"', '"signature-key"'] }));
refuse("covers-what-is-missing", "missing_component", made({ cover: ['"@method"', '"@target-uri"', '"x-tea"', '"signature-key"'], as: { '"x-tea"': "" } }));
refuse("covers-what-is-not-read", "unsupported_component", made({ cover: ['"@method"', '"@target-uri"', '"@query-param";name="x"', '"signature-key"'], as: { '"@query-param";name="x"': "" } }));
refuse("too-many-components", "too_much", made({ headers: Object.fromEntries(Array.from({ length: 14 }, (_, i) => [`x-${i}`, "1"])), cover: ['"@method"', '"@target-uri"', '"signature-key"', ...Array.from({ length: 14 }, (_, i) => `"x-${i}"`)] }));
refuse("label-twice", "bad_header", made({ headers: { "signature-key": `${hwk(SECOND)}, ${hwk(FIRST)}` } }), { why: "two answers to who signed" });
refuse("wrong-keyid", "wrong_keyid", made({ params: `;created=${now};expires=${now + 60};nonce="vector-wrong-keyid";keyid="${print(SECOND)}";tag="xenia-symbolon"` }));
refuse("key-with-kid", "unsupported_key", made({ headers: { "signature-key": hwk(FIRST, "sig", ';alg="Ed25519";kid="me"') } }));
refuse("vague-alg", "unsupported_key", made({ headers: { "signature-key": hwk(FIRST, "sig", ';alg="EdDSA"') } }));
refuse("other-scheme", "unsupported_key", made({ headers: { "signature-key": hwk(FIRST).replace("hwk", "jwks") } }));
// With the identity point as both key and commitment and a zero scalar, the equation holds for every message.
const identity = Buffer.from([1, ...Array(31).fill(0)]), forge = Buffer.concat([identity, Buffer.alloc(32)]).toString("base64");
refuse("small-order-key", "bad_key", made({ headers: { "signature-key": hwk({ x: identity.toString("base64url") }) }, forge }), { why: "the forgery fits every message, and some libraries let it pass" });
refuse("key-not-canonical", "bad_key", made({ headers: { "signature-key": hwk({ x: Buffer.from([0xee, ...Array(30).fill(0xff), 0x7f]).toString("base64url") }) }, forge }), { why: "a second spelling of the same bad point" });
refuse("address-without-the-key", "key_not_listed", byAddress(), { directory: listed(SECOND) });
refuse("address-with-a-query", "bad_address", byAddress({ headers: { "signature-key": null, "signature-agent": `sig="${address}?user=1"` } }), { directory: listed(FIRST), why: "the query is dropped from the name, so two guests would share it" });
refuse("address-without-keyid", "no_keyid", byAddress({ params: `;created=${now};expires=${now + 60};nonce="vector-no-keyid-1";tag="web-bot-auth"` }), { directory: listed(FIRST) });
refuse("address-with-another-alg", "unsupported_key", byAddress({ params: `;created=${now};expires=${now + 60};nonce="vector-other-alg";keyid="${print(FIRST)}";alg="rsa-pss-sha512";tag="web-bot-auth"` }), { directory: listed(FIRST) });
refuse("address-in-a-second-spelling", "bad_address", byAddress({ headers: { "signature-key": null, "signature-agent": `sig="${address}|1"` } }), { directory: listed(FIRST), why: "| and %7C would be two names for one address" });
refuse("older-address-not-covered", "address_not_covered", byAddress({ headers: { "signature-key": null, "signature-agent": `"${address}"` }, cover: ['"@method"', '"@target-uri"'] }), { directory: listed(FIRST) });
refuse("address-not-covered", "address_not_covered", byAddress({ cover: ['"@method"', '"@target-uri"'] }), { directory: listed(FIRST) });

export const vectors = {
  schema_version: "xenia.symbolon.vectors/0.1",
  read_me: "Each case is one request as it reaches a house. `origin` is the house's own origin (https://house.example unless given), `now` its clock in Unix seconds, `directory` what each address answers with (missing: this house looks no address up). `expect` lists who signed, or the code of the rule that refuses. Where several rules would refuse, any of them is right. `unsigned_change` marks requests changed after signing; the others carry a sound signature.",
  test_keys: { first: { ...FIRST, thumbprint: print(FIRST), source: "RFC 9421 B.1.4" }, second: { ...SECOND, thumbprint: print(SECOND), source: "RFC 8037 A.1" } },
  holds, refusals,
};
export const written = JSON.stringify(vectors, null, 2) + "\n";
if (process.argv[1] && fileURLToPath(import.meta.url) === realpathSync(process.argv[1])) {
  writeFileSync(new URL("vectors.json", import.meta.url), written);
  console.log(`${holds.length} that hold, ${refusals.length} refusals`);
}
