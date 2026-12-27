// SPDX-License-Identifier: MPL-2.0
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, statSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { house } from "../symbolon/0.1/house.mjs";
import { run } from "../symbolon/0.1/guest.mjs";
import { keeper, memoryStore } from "../symbolon/0.1/keeping.mjs";
import { SymbolonError, newKey, publicBytes, resolver, sign, thumbprint, verify } from "../symbolon/0.1/symbolon.mjs";

const base = new URL("../symbolon/0.1/", import.meta.url);
const vectors = JSON.parse(readFileSync(new URL("vectors.json", base), "utf8"));
const origin = "https://house.example", url = `${origin}/symbolon`, now = 1798329600;
const code = async promise => { try { await promise; } catch (e) { assert.ok(e instanceof SymbolonError, String(e)); return e.code; } return "no refusal"; };

for (const c of [...vectors.holds, ...vectors.refusals]) test(`vector ${c.name}`, async () => {
  const run = verify(c.request, { origin: c.origin ?? origin, now: c.now, resolve: c.directory && (async u => c.directory[u.href]?.keys ?? []) });
  if (c.expect.refused) return assert.equal(await code(run), c.expect.refused);
  const { guests } = await run;
  assert.deepEqual(guests.map(({ label, form, id, thumbprint, binds }) => ({ label, form, id, thumbprint, binds })), c.expect.guests);
});

test("vectors.json is what make-vectors.mjs writes", () => {
  const before = readFileSync(new URL("vectors.json", base), "utf8");
  execFileSync(process.execPath, [new URL("make-vectors.mjs", base).pathname]);
  const after = readFileSync(new URL("vectors.json", base), "utf8");
  if (before !== after) writeFileSync(new URL("vectors.json", base), before);
  assert.equal(after, before);
});

test("RFC 8037 A.3 thumbprint", async () => assert.equal(await thumbprint(vectors.test_keys.second), "kPrK_qmxVWaYVA9wwBF6Iuo3vVzz7TxHCTwXBygrS4k"));

test("every one-character change to a signed act is refused or leaves the same guest", async () => {
  const c = vectors.holds.find(v => v.name === "act"), who = c.expect.guests[0].id;
  let refused = 0, same = 0, stranger = 0;
  for (const name of Object.keys(c.request.headers)) for (let i = 0; i < c.request.headers[name].length; i++) {
    const value = c.request.headers[name], headers = { ...c.request.headers, [name]: value.slice(0, i) + (value[i] === "a" ? "b" : "a") + value.slice(i + 1) };
    try {
      const { guests } = await verify({ ...c.request, headers }, { origin, now });
      if (guests.length) { assert.equal(guests[0].id, who); same++; } else stranger++;
    } catch (e) { assert.ok(e instanceof SymbolonError, `${name}[${i}]: ${e}`); refused++; }
  }
  console.log({refused,same,stranger}); assert.equal(same, 0);
  assert.ok(stranger <= "xenia-symbolon".length + "tag".length, `${stranger} read as unsigned`);
});

test("a private key never appears in what is sent", async () => {
  const { privateJwk } = await newKey();
  assert.ok(!JSON.stringify(await sign({ method: "POST", url, body: "{}" }, { key: privateJwk })).includes(privateJwk.d));
});

test("a signature is only made for https, or for this computer", async () => {
  const { privateJwk: key } = await newKey();
  assert.equal(await code(sign({ url: "http://house.example/symbolon" }, { key })), "insecure_url");
  assert.equal(await code(sign({ url: "http://localhost.evil.example/symbolon" }, { key })), "insecure_url");
  assert.equal(await code(sign({ url: "http://127.0.0.1.evil.example/symbolon" }, { key })), "insecure_url");
  assert.equal(await code(sign({ url: "http://127.0.0.1:9/symbolon" }, { key })), "no refusal");
});

// ── the house ──

async function setup(options = {}) {
  let t = now; const store = memoryStore({ clock: () => t });
  const answer = keeper({ origin, store, clock: () => t, ...options });
  const send = async (act, keys = {}) => {
    const request = { method: act ? "POST" : "GET", url, body: act && JSON.stringify({ act }) };
    const headers = keys.key ? await sign(request, { now: t, ...keys }) : {};
    return { ...await answer({ ...request, headers }), sent: { ...request, headers } };
  };
  return { answer, send, store, wait: s => { t += s; } };
}

test("a stranger is told how it works and nothing is kept", async () => {
  const { send, store } = await setup(); const { status, body } = await send();
  assert.equal(status, 200); assert.equal(body.kind, "offer"); assert.equal(body.needed_for_reading, false);
  assert.deepEqual(body.accepts, ["key"]); assert.equal(store.size(), 0);
});

test("asking whether we have met writes nothing", async () => {
  const { send, store } = await setup(); const { privateJwk: key } = await newKey();
  const { status, body } = await send(null, { key });
  assert.equal(status, 200); assert.equal(body.met, false); assert.equal(store.size(), 0);
});

test("meet, return, replace, leave", async () => {
  const { send, store } = await setup(); const old = (await newKey()).privateJwk, fresh = (await newKey()).privateJwk;
  assert.equal((await send("meet", { key: old })).status, 201);
  assert.equal((await send("meet", { key: old })).body.effect, "not_applied");
  assert.equal((await send(null, { key: old })).body.since, "2026-12-27");
  assert.equal((await send("replace", { key: old, also: fresh })).body.effect, "applied");
  assert.equal((await send(null, { key: old })).body.met, false);
  assert.equal((await send(null, { key: fresh })).body.met, true);
  const left = await send("leave", { key: fresh });
  assert.equal(left.body.effect, "applied"); assert.equal(left.body.deleted.length, 2); assert.equal(store.size(), 0);
  assert.equal((await send("leave", { key: fresh })).body.effect, "not_applied");
});

test("an act works once, even if someone else sends it again", async () => {
  const { send, answer, store } = await setup(); const { privateJwk: key } = await newKey();
  const met = await send("meet", { key }), left = await send("leave", { key });
  assert.equal(left.status, 200);
  const again = await answer(met.sent);
  assert.equal(again.status, 409); assert.equal(again.body.code, "seen_before"); assert.equal(store.size(), 0);
});

test("replace needs both keys, a guest who has met, and a new key nobody uses", async () => {
  const { send, answer } = await setup(); const a = (await newKey()).privateJwk, b = (await newKey()).privateJwk, c = (await newKey()).privateJwk;
  assert.equal((await send("replace", { key: a, also: b })).body.code, "not_met");
  await send("meet", { key: a }); await send("meet", { key: b });
  assert.equal((await send("replace", { key: a })).body.code, "signatures");
  assert.equal((await send("replace", { key: a, also: b })).body.code, "taken");
  assert.equal((await send("replace", { key: a, also: a })).body.code, "same_key");
  // Swapping the two labels must not let the new key take the old one's place by itself.
  const { sent } = await send("meet", { key: c, also: a }); assert.equal((await answer(sent)).body.code, "signatures");
});

test("an unsigned act, a wrong body and other methods are refused with somewhere to go", async () => {
  const { answer, send } = await setup(); const { privateJwk: key } = await newKey();
  const unsigned = await answer({ method: "POST", url, headers: {}, body: '{"act":"meet"}' });
  assert.equal(unsigned.status, 401); assert.equal(unsigned.body.code, "unsigned"); assert.ok(unsigned.headers["accept-signature"]);
  assert.equal((await send("stay", { key })).body.code, "act");
  const gone = await answer({ method: "DELETE", url, headers: {} });
  assert.equal(gone.status, 405); assert.equal(gone.headers.allow, "GET, HEAD, POST");
  for (const r of [unsigned, gone]) { assert.equal(r.body.effect, "not_applied"); assert.equal(r.body.next.href, url); }
});

test("a host-only signature is noticed but cannot act or ask", async () => {
  const c = vectors.holds.find(v => v.name === "web-bot-auth-draft-E.2.2");
  const answer = keeper({ origin: "https://example.com", store: memoryStore(), clock: () => c.now, resolve: async u => c.directory[u.href].keys });
  assert.equal((await answer({ ...c.request, method: "POST", body: '{"act":"meet"}' })).body.code, "too_loose");
  assert.equal((await answer(c.request)).body.code, "too_loose");
});

test("leaving also names what else the house deleted and kept", async () => {
  const { send } = await setup({ onLeave: () => ({ deleted: ["your name"], kept: [{ what: "a public rating", why: "others wrote it", until: "no end set" }] }) });
  const { privateJwk: key } = await newKey(); await send("meet", { key });
  const { body } = await send("leave", { key });
  assert.ok(body.deleted.includes("your name")); assert.ok(body.kept.some(k => k.what === "a public rating"));
});

// ── addresses ──

test("a house looks up only what it allows, and never an inside address", async () => {
  let asked = 0; const get = async () => { asked++; return new Response('{"keys":[]}'); };
  const open = resolver({ allow: () => true, fetch: get }), closed = resolver({ allow: () => false, fetch: get });
  for (const inside of ["https://localhost/k", "https://127.0.0.1/k", "https://2130706433/k", "https://[::1]/k", "https://db.internal/k", "https://printer.local/k", "https://intranet/k", "https://keys.example:8443/k"])
    assert.equal(await code(open(new URL(inside), now)), "address_not_accepted", inside);
  assert.equal(await code(closed(new URL("https://keys.example/k"), now)), "address_not_accepted");
  assert.equal(asked, 0);
  await open(new URL("https://keys.example/k"), now); await open(new URL("https://keys.example/k"), now);
  assert.equal(asked, 1);
});

test("a redirect, a long answer, a slow answer and a wrong shape are all refused", async () => {
  const at = get => code(resolver({ allow: () => true, fetch: get, milliseconds: 30 })(new URL("https://keys.example/k"), now));
  assert.equal(await at(async () => new Response(null, { status: 302, headers: { location: "https://other.example/" } })), "address_unreachable");
  assert.equal(await at(async () => new Response("x".repeat(70000))), "address_unreachable");
  const awake = setInterval(() => {}, 10);                     // a timeout signal alone doesn't keep Node running
  assert.equal(await at((_, { signal }) => new Promise((_, stop) => signal.addEventListener("abort", () => stop(signal.reason)))), "address_unreachable");
  clearInterval(awake);
  assert.equal(await at(async () => new Response("[]")), "bad_address");
  assert.equal(await at(async () => new Response(JSON.stringify({ keys: Array(33).fill({}) }))), "bad_address");
});

test("listed keys that are early, over, for something else or broken are passed by", async () => {
  const good = { kty: "OKP", crv: "Ed25519", x: vectors.test_keys.first.x };
  const keys = [{ ...good, nbf: now + 1 }, { ...good, exp: now }, { ...good, use: "enc" }, { kty: "RSA" }, null, { ...good, x: "AA" }, { ...good, kid: "anything", exp: now + 1 }];
  assert.deepEqual(await resolver({ allow: () => true, fetch: async () => new Response(JSON.stringify({ keys })) })(new URL("https://keys.example/k"), now), [good]);
});

test("small-order and second spellings of keys are refused", () => {
  const hex = h => ({ kty: "OKP", crv: "Ed25519", x: Buffer.from(h, "hex").toString("base64url") });
  const bad = ["00".repeat(32), "01" + "00".repeat(31), "00".repeat(31) + "80", "01" + "00".repeat(30) + "80", "ec" + "ff".repeat(30) + "7f", "ec" + "ff".repeat(31),
    "26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc05", "26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc85",
    "c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac037a", "c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac03fa",
    "ed" + "ff".repeat(30) + "7f", "ee" + "ff".repeat(30) + "7f", "ff".repeat(32)];
  for (const h of bad) assert.throws(() => publicBytes(hex(h)), { code: "bad_key" }, h);
});

// ── the guest's tool against the house's ──

test("the two tools meet over HTTP, and a lost answer costs nobody their key", async t => {
  const dir = mkdtempSync(join(tmpdir(), "symbolon-")); const before = process.env.SYMBOLON_KEYS; process.env.SYMBOLON_KEYS = join(dir, "keys");
  const home = await house();
  t.after(async () => { await home.close(); rmSync(dir, { recursive: true }); if (before === undefined) delete process.env.SYMBOLON_KEYS; else process.env.SYMBOLON_KEYS = before; });
  const there = `${home.origin}/symbolon`;
  assert.equal((await run("return", there)).answer.kind, "no_key");
  assert.equal((await run("look", there)).answer.kind, "offer");
  assert.equal((await run("meet", there)).status, 201);
  const [file] = readdirSync(process.env.SYMBOLON_KEYS), path = join(process.env.SYMBOLON_KEYS, file);
  assert.equal(statSync(path).mode & 0o777, 0o600); assert.equal(statSync(process.env.SYMBOLON_KEYS).mode & 0o777, 0o700);
  const old = readFileSync(path, "utf8");
  assert.equal((await run("replace", there)).answer.effect, "applied");
  const fresh = readFileSync(path, "utf8"); assert.notEqual(fresh, old);
  // As if the house had answered and the answer never came: old key in place, new one waiting.
  writeFileSync(path, old, { mode: 0o600 }); writeFileSync(`${path}.next`, fresh, { mode: 0o600 });
  assert.equal((await run("return", there)).answer.met, true);
  assert.equal(readFileSync(path, "utf8"), fresh);
  assert.equal((await run("leave", there)).answer.effect, "applied");
  assert.deepEqual(readdirSync(process.env.SYMBOLON_KEYS), []); assert.equal(home.store.size(), 0);
});

test("the page's worked example is the vector", () => {
  const page = readFileSync(new URL("README.md", base), "utf8"), { headers } = vectors.holds.find(v => v.name === "visit").request;
  assert.ok(page.includes(`Signature-Key: ${headers["signature-key"]}`)); assert.ok(page.includes(`Signature-Input: ${headers["signature-input"]}`));
});
