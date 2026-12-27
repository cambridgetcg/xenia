// SPDX-License-Identifier: MPL-2.0
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { run, waitAtMost } from "../symbolon/0.1/guest.mjs";
import { house } from "../symbolon/0.1/house.mjs";
import { keeper, memoryStore } from "../symbolon/0.1/keeping.mjs";
import { written } from "../symbolon/0.1/make-vectors.mjs";
import { SymbolonError, addressOf, newKey, publicBytes, resolver, sign, thumbprint, verify } from "../symbolon/0.1/symbolon.mjs";

const read = name => readFileSync(new URL(`../symbolon/0.1/${name}`, import.meta.url), "utf8");
const vectors = JSON.parse(read("vectors.json"));
const origin = "https://house.example", url = `${origin}/symbolon`, now = 1798329600;
const code = async promise => { try { await promise; } catch (e) { assert.ok(e instanceof SymbolonError, String(e.stack)); return e.code; } return "no refusal"; };
const fresh = async () => (await newKey()).privateJwk;
const vector = name => [...vectors.holds, ...vectors.refusals].find(v => v.name === name);
const listed = directory => directory && (async (u, _, named) => { for (const k of directory[u.href]?.keys ?? []) if (await thumbprint(k) === named) return k; return null; });

for (const c of [...vectors.holds, ...vectors.refusals]) test(`vector ${c.name}`, async () => {
  const answer = verify(c.request, { origin: c.origin ?? origin, now: c.now, resolve: listed(c.directory) });
  if (c.expect.refused) return assert.equal(await code(answer), c.expect.refused);
  assert.deepEqual((await answer).guests.map(({ label, form, id, thumbprint, binds }) => ({ label, form, id, thumbprint, binds })), c.expect.guests);
});
test("vectors.json is what make-vectors.mjs writes", () => assert.equal(read("vectors.json"), written));
test("RFC 8037 A.3 thumbprint", async () => assert.equal(await thumbprint(vectors.test_keys.second), "kPrK_qmxVWaYVA9wwBF6Iuo3vVzz7TxHCTwXBygrS4k"));
test("the small-order vector is a real forgery: its equation holds for every message", () => {
  // Ed25519 accepts when [S]B = R + [k]A. Here A and R are both the identity and S is 0, so k, which is all
  // that depends on the message, drops out. Whether a library notices differs by library and version.
  const { headers } = vector("small-order-key").request, identity = "01" + "00".repeat(31);
  assert.equal(Buffer.from(headers["signature-key"].match(/x="([^"]+)"/)[1], "base64url").toString("hex"), identity);
  assert.equal(Buffer.from(headers.signature.slice(5, -1), "base64").toString("hex"), identity + "00".repeat(32));
});
test("the page's worked example is the vector", () => {
  const { headers } = vector("visit").request, page = read("README.md");
  assert.ok(page.includes(`Signature-Key: ${headers["signature-key"]}`)); assert.ok(page.includes(`Signature-Input: ${headers["signature-input"]}`));
});

test("no one-character change to a signed act is read as a guest", async () => {
  const c = vector("act"); let refused = 0, stranger = 0;
  for (const name of Object.keys(c.request.headers)) for (let i = 0; i < c.request.headers[name].length; i++) {
    const value = c.request.headers[name], headers = { ...c.request.headers, [name]: value.slice(0, i) + (value[i] === "a" ? "b" : "a") + value.slice(i + 1) };
    try { assert.equal((await verify({ ...c.request, headers }, { origin, now })).guests.length, 0, `${name}[${i}]`); stranger++; }
    catch (e) { assert.ok(e instanceof SymbolonError, `${name}[${i}]: ${e.stack}`); refused++; }
  }
  assert.ok(refused > 300 && stranger < 20, `${refused} refused, ${stranger} read as unsigned`);
});
test("a body that can't be read as bytes is refused, never taken as empty", async () => {
  const key = await fresh(), headers = await sign({ method: "POST", url }, { key, now });
  for (const body of [new Request(url, { method: "POST", body: "{}" }).body, { act: "leave" }, new Blob(["{}"]), 7])
    assert.equal(await code(verify({ method: "POST", url, headers, body }, { origin, now })), "unreadable_body");
  assert.equal(await code(verify(new Request(url, { method: "POST", headers, body: "{}" }), { origin, now })), "unreadable_body");
  const view = new DataView(new TextEncoder().encode("..{}..").buffer, 2, 2), whole = await sign({ method: "POST", url, body: "{}" }, { key, now });
  assert.equal((await verify({ method: "POST", url, headers: whole, body: view }, { origin, now })).guests[0].binds, "request");
});
test("headers may be a plain object in any case, or a Headers object", async () => {
  const { request } = vector("visit"), loud = Object.fromEntries(Object.entries(request.headers).map(([k, v]) => [k.toUpperCase(), v]));
  for (const headers of [loud, new Headers(request.headers)]) assert.equal((await verify({ ...request, headers }, { origin, now })).guests.length, 1);
});
test("checking a hostile header stays cheap", async () => {
  const members = Array.from({ length: 1500 }, (_, i) => `a${i}=1`).join(", "), covered = Array.from({ length: 300 }, (_, i) => `"signature-key";key="a${i}"`).join(" ");
  const request = { method: "GET", url, headers: { "signature-key": members, "signature-input": `sig=("@target-uri" ${covered});created=${now};expires=${now + 9};tag="xenia-symbolon"`, signature: `sig=:${Buffer.alloc(64).toString("base64")}:` } };
  const began = performance.now(); assert.equal(await code(verify(request, { origin, now })), "too_much"); assert.ok(performance.now() - began < 50);
});

test("a private key is never in what is sent, and a key that can't be read out can still sign", async () => {
  const key = await fresh(); assert.ok(!JSON.stringify(await sign({ method: "POST", url, body: "{}" }, { key })).includes(key.d));
  const pair = await crypto.subtle.generateKey({ name: "Ed25519" }, false, ["sign", "verify"]), { kty, crv, x } = await crypto.subtle.exportKey("jwk", pair.publicKey);
  assert.equal((await verify({ url, headers: await sign({ url }, { key: { kty, crv, x, secret: pair.privateKey }, now }) }, { origin, now })).guests.length, 1);
});
test("a signature is only made for https, or for this computer", async () => {
  const key = await fresh();
  for (const [where, expected] of [["http://house.example/", "insecure_url"], ["http://localhost.evil.example/", "insecure_url"], ["http://127.0.0.1.evil.example/", "insecure_url"], ["http://127.0.0.1:9/", "no refusal"], ["http://localhost:9/", "no refusal"]])
    assert.equal(await code(sign({ url: where }, { key })), expected, where);
});
test("small-order points and second spellings of keys are refused", () => {
  const bad = ["00".repeat(32), "01" + "00".repeat(31), "00".repeat(31) + "80", "01" + "00".repeat(30) + "80", "ec" + "ff".repeat(30) + "7f", "ec" + "ff".repeat(31),
    "26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc05", "26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc85",
    "c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac037a", "c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac03fa",
    "ed" + "ff".repeat(30) + "7f", "ee" + "ff".repeat(30) + "7f", "ff".repeat(32)];
  for (const h of bad) assert.throws(() => publicBytes({ kty: "OKP", crv: "Ed25519", x: Buffer.from(h, "hex").toString("base64url") }), { code: "bad_key" }, h);
});

// ── the house ──

function setup(options = {}) {
  let t = now; const clock = () => t, store = options.store?.(clock) ?? memoryStore({ clock });
  const answer = keeper({ origin, clock, ...options, store });
  const send = async (act, keys = {}) => {
    const request = { method: act ? "POST" : "GET", url, body: act && JSON.stringify({ act }) }, sent = { ...request, headers: keys.key ? await sign(request, { now: t, ...keys }) : {} };
    return { ...await answer(sent), sent };
  };
  return { answer, send, store, wait: s => { t += s; } };
}
test("a stranger is told how it works, what would be kept, and that a lost key can't be restored", async () => {
  const { send, store } = setup(), { status, body } = await send();
  assert.equal(status, 200); assert.equal(body.kind, "offer"); assert.equal(body.needed_for_reading, false); assert.deepEqual(body.accepts, ["key"]);
  assert.ok(body.if_you_lose_the_key); assert.ok(!("signature" in body)); assert.equal(store.remembered().length, 0);
});
test("an unsigned request is a stranger's, however odd it is", async () => {
  for (const request of [{ method: "GET", url: "//x" }, { method: "GET", url: "/x?" }, { method: "GET", url: "/x?q='tea'" }, { method: "GET", url: "http://house.example/x" }, { method: "POST", url, body: new Blob(["x"]).stream() }, { method: "GET", url, headers: { signature: ":::" } }])
    assert.deepEqual(await verify(request, { origin, now }), { guests: [], skipped: [] });
  assert.ok(!("signature" in (await setup().answer({ method: "GET", url: "/symbolon?", headers: {} })).body));
});
test("what others put in the shared headers leaves ours alone, up to 16384 characters", async () => {
  const { request } = vector("visit"), beside = (input, signature) => ({ ...request, headers: { ...request.headers, "signature-input": `${input}, ${request.headers["signature-input"]}`, signature: `${signature}, ${request.headers.signature}` } });
  assert.equal((await verify(beside('pq=("@path");alg="ml-dsa-65"', `pq=:${Buffer.alloc(3309).toString("base64")}:`), { origin, now })).guests.length, 1);
  assert.equal(await code(verify(beside('pq=("@path")', `pq=:${Buffer.alloc(12600).toString("base64")}:`), { origin, now })), "too_much");
});
test("a key that came without its signature is named", async () => {
  const { "signature-input": _, ...headers } = vector("visit").request.headers, { body } = await setup().answer({ method: "GET", url, headers });
  assert.equal(body.kind, "offer"); assert.equal(body.signature.code, "incomplete");
});
test("a signature that was not read is named beside the one that was", async () => {
  const { answer } = setup(); assert.deepEqual((await answer(vector("key-beside-address").request)).body.not_read, [{ label: "web", code: "key_given" }]);
});
test("the page stays readable whatever signature arrives", async () => {
  const key = await fresh();
  for (const c of [...vectors.holds, ...vectors.refusals]) {
    const answer = keeper({ origin: c.origin ?? origin, store: memoryStore(), clock: () => c.now });
    const { status, body } = await answer({ ...c.request, method: "GET" }); assert.equal(status, 200, c.name); assert.ok(["offer", "recognition"].includes(body.kind));
  }
  const { answer } = setup(), late = await answer({ method: "GET", url, headers: await sign({ url }, { key, now: now - 600 }) });
  assert.equal(late.status, 200); assert.equal(late.body.signature.code, "expired");
  assert.equal((await answer({ method: "GET", url: "//", headers: {} })).status, 200);
});
test("a signature for the host only is noticed, and can neither ask nor act", async () => {
  const c = vector("web-bot-auth-draft-E.2.2"), answer = keeper({ origin: c.origin, store: memoryStore(), clock: () => c.now, resolve: listed(c.directory) });
  const { body } = await answer(c.request); assert.equal(body.kind, "offer"); assert.equal(body.signature.code, "too_loose"); assert.equal(body.signature.as.id, c.expect.guests[0].id);
  const act = await answer({ ...c.request, method: "POST", body: '{"act":"meet"}' }); assert.equal(act.status, 403); assert.equal(act.body.code, "too_loose");
});
test("asking whether we have met writes nothing", async () => {
  const { send, store } = setup(), { status, body } = await send(null, { key: await fresh() });
  assert.equal(status, 200); assert.equal(body.met, false); assert.equal(store.remembered().length, 0);
});
test("meet, return, replace, leave", async () => {
  const { send, store } = setup(), old = await fresh(), next = await fresh();
  assert.equal((await send("meet", { key: old })).status, 201);
  assert.equal((await send("meet", { key: old })).body.effect, "not_applied");
  assert.equal((await send(null, { key: old })).body.since, "2026-12-27");
  assert.equal((await send("replace", { key: old, also: next })).body.effect, "applied");
  assert.equal((await send(null, { key: old })).body.met, false);
  assert.equal((await send(null, { key: next })).body.met, true);
  const left = await send("leave", { key: next });
  assert.equal(left.body.effect, "applied"); assert.equal(left.body.deleted.length, 2); assert.equal(store.size(), 0);
  assert.equal((await send("leave", { key: next })).body.effect, "not_applied");
});
test("after leaving, nothing the house still holds contains the guest's id", async () => {
  const { send, store } = setup(), key = await fresh(), print = await thumbprint(key);
  await send("meet", { key }); assert.ok(store.remembered().join().includes(print));
  await send("leave", { key }); assert.ok(store.remembered().length > 0); assert.ok(!store.remembered().join().includes(print));
});
test("a guest who never met leaves only a hash of the act, for six minutes", async () => {
  const { send, store, wait } = setup(), a = await fresh(), b = await fresh();
  const left = await send("leave", { key: a }); assert.equal(left.body.effect, "not_applied"); assert.equal(left.body.kept.length, 1);
  assert.equal((await send("replace", { key: a, also: b })).body.code, "not_met");
  const kept = store.remembered().join(); assert.ok(kept && !kept.includes(await thumbprint(a)) && !kept.includes(await thumbprint(b)));
  wait(360); await send(); await send(null, { key: a }); assert.equal(store.remembered().length, 0);
});
test("an act works once, even if someone else sends it again", async () => {
  const { send, answer, store } = setup(), key = await fresh();
  const met = await send("meet", { key }); await send("leave", { key });
  const again = await answer(met.sent); assert.equal(again.status, 409); assert.equal(again.body.code, "seen_before"); assert.equal(store.size(), 0);
});
test("an act that did nothing can't do something later", async () => {
  const { send, answer, store } = setup(), a = await fresh(), b = await fresh();
  const early = [await send("leave", { key: a }), await send("replace", { key: a, also: b })];
  await send("meet", { key: a }); const spare = await send("meet", { key: a }); assert.equal(spare.body.effect, "not_applied");
  for (const { sent } of early) assert.equal((await answer(sent)).body.code, "seen_before");
  assert.equal((await send(null, { key: a })).body.met, true); await send("leave", { key: a });
  assert.equal((await answer(spare.sent)).body.code, "seen_before"); assert.equal(store.size(), 0);
});
test("a store that answers in other words stops the act instead of passing for done", async () => {
  for (const [verb, act] of [["add", "meet"], ["move", "replace"]]) {
    const { send } = setup({ store: clock => ({ ...memoryStore({ clock }), [verb]: () => undefined }) });
    await assert.rejects(send(act, { key: await fresh(), ...(act === "replace" ? { also: await fresh() } : {}) }), /the store's/);
  }
});
test("a signer that does just what the challenge asks is let in", async () => {
  const { answer } = setup(), { headers } = await answer({ method: "POST", url, headers: {}, body: '{"act":"meet"}' });
  assert.match(headers["accept-signature"], /^sig=\("@method" "@target-uri" "content-digest" "signature-key"\);created;expires;nonce="([0-9a-f-]{36})";tag="xenia-symbolon"$/);
  const key = await fresh(), request = { method: "POST", url, body: '{"act":"meet"}' }, nonce = headers["accept-signature"].match(/nonce="([^"]+)"/)[1];
  assert.equal((await answer({ ...request, headers: await sign(request, { key, now, nonce }) })).status, 201);
});
test("an act sent again at its very last moment, to a slow store, still works once", async () => {
  const { send, answer, store, wait } = setup({ store: clock => { const m = memoryStore({ clock }); return { ...m, once: async (...a) => { wait(m.slow ?? 0); return m.once(...a); }, slowly: s => { m.slow = s; } }; } }), key = await fresh();
  await send("meet", { key }); const left = await send("leave", { key }); await send("meet", { key });
  wait(59.9); store.slowly(2);
  const again = await answer(left.sent); assert.equal(again.body.code, "seen_before"); assert.equal(store.size(), 1);
});
test("a signature that runs out while the store is slow does nothing", async () => {
  const { answer, store, wait } = setup({ store: clock => { const m = memoryStore({ clock }); return { ...m, once: (...a) => { wait(2); return m.once(...a); } }; } }), request = { method: "POST", url, body: '{"act":"meet"}' };
  const late = await answer({ ...request, headers: await sign(request, { key: await fresh(), now: now - 59 }) }); assert.equal(late.status, 403); assert.equal(late.body.code, "expired"); assert.equal(store.size(), 0);
});
test("replace needs both keys, a guest who has met, and a new key nobody uses", async () => {
  const { send, answer } = setup(), a = await fresh(), b = await fresh(), c = await fresh();
  await send("meet", { key: a }); await send("meet", { key: b });
  assert.equal((await send("replace", { key: a })).body.code, "signatures");
  assert.equal((await send("replace", { key: a, also: b })).body.code, "taken");
  assert.equal((await send("replace", { key: a, also: a })).body.code, "same_key");
  assert.equal((await send("meet", { key: c, also: a })).body.code, "signatures");
  // The new key alone, wearing the old one's label, moves nothing.
  const { sent } = await send("replace", { key: a, also: c }), swap = v => v.replace("sig=", "tmp=").replace("next=", "sig=").replace("tmp=", "next=");
  assert.equal((await answer({ ...sent, headers: { ...sent.headers, "signature-input": swap(sent.headers["signature-input"]), signature: swap(sent.headers.signature), "signature-key": swap(sent.headers["signature-key"]) } })).body.code, "not_yours");
});
test("acts that cross each other end in one true state", async () => {
  const later = clock => { const m = memoryStore({ clock }), slow = f => async (...a) => { await new Promise(r => setTimeout(r, Math.random() * 6)); return f(...a); }; return { ...m, ...Object.fromEntries(["get", "add", "move", "drop", "once"].map(k => [k, slow(m[k])])) }; };
  for (let i = 0; i < 25; i++) {
    const { send, store } = setup({ store: later }), a = await fresh(), b = await fresh(), c = await fresh(); await send("meet", { key: a });
    const [toB, toC] = await Promise.all([send("replace", { key: a, also: b }), send("replace", { key: a, also: c })]);
    assert.equal([toB, toC].filter(r => r.body.effect === "applied").length, 1); assert.equal(store.size(), 1);
    const winner = toB.body.effect === "applied" ? b : c;
    const [left, met] = await Promise.all([send("leave", { key: winner }), send("meet", { key: winner })]);
    assert.equal(store.size(), left.body.effect === "applied" && met.body.effect !== "applied" ? 0 : 1, JSON.stringify([left.body.effect, met.body.effect]));
  }
});
test("a full house says so and changes nothing", async () => {
  const { send, store } = setup({ store: clock => memoryStore({ clock, most: 1 }) }); await send("meet", { key: await fresh() });
  const { status, body } = await send("meet", { key: await fresh() }); assert.equal(status, 503); assert.equal(body.code, "full"); assert.equal(store.size(), 1); assert.equal((await send()).status, 200);
});
test("refusals say what became of the act and where to read how it works", async () => {
  const { answer, send } = setup(), key = await fresh();
  const unsigned = await answer({ method: "POST", url, headers: {}, body: '{"act":"meet"}' }), gone = await answer({ method: "DELETE", url, headers: {} }), odd = await send("stay", { key });
  assert.deepEqual([unsigned.status, unsigned.body.code, gone.status, gone.headers.allow, odd.status, odd.body.code], [403, "unsigned", 405, "GET, HEAD, POST", 422, "act"]);
  assert.ok(unsigned.headers["accept-signature"]);
  assert.equal((await send("replace", { key, also: key })).body.code, "same_key");
  for (const r of [unsigned, gone, odd]) { assert.equal(r.body.effect, "not_applied"); assert.equal(r.body.next.href, url); }
  const address = await keeper({ origin, store: memoryStore(), clock: () => now })({ ...vector("address").request, method: "POST", body: '{"act":"meet"}' });
  assert.equal(address.body.code, "address_not_accepted");
});
test("leaving names what else was deleted and what stays", async () => {
  const { send } = setup({ store: clock => { const m = memoryStore({ clock }); return { ...m, drop: id => m.drop(id) && { deleted: ["your name"], kept: [{ what: "a public rating", why: "others wrote it", until: "no end set" }] } }; } }), key = await fresh();
  await send("meet", { key }); const { body } = await send("leave", { key }); assert.ok(body.deleted.includes("your name")); assert.ok(body.kept.some(k => k.what === "a public rating"));
});

// ── addresses ──

const good = { kty: "OKP", crv: "Ed25519", x: vectors.test_keys.first.x }, goodPrint = vectors.test_keys.first.thumbprint, keys = "https://keys.example/k";
const answers = list => async () => new Response(JSON.stringify({ keys: list }));
test("a house looks up only what it allows, and never a name that points inside", async () => {
  let asked = 0; const get = async () => { asked++; return new Response('{"keys":[]}'); }, open = resolver({ allow: () => true, fetch: get });
  for (const inside of ["https://localhost/k", "https://127.0.0.1/k", "https://2130706433/k", "https://[::1]/k", "https://db.internal/k", "https://db.corp/k", "https://api.default.svc/k", "https://printer.local/k", "https://intranet/k", "https://keys.example:8443/k"])
    assert.equal(await code(open(new URL(inside), now, goodPrint)), "address_not_accepted", inside);
  assert.equal(await code(resolver({ allow: ["other.example"], fetch: get })(new URL(keys), now, goodPrint)), "address_not_accepted");
  assert.equal(asked, 0); assert.throws(() => resolver({}), TypeError);
});
test("one question at a time for one address, and a failure is remembered", async () => {
  let asked = 0; const bad = resolver({ allow: ["keys.example"], fetch: async () => { asked++; await new Promise(r => setTimeout(r, 5)); return new Response(null, { status: 403 }); } });
  const all = await Promise.all(Array.from({ length: 50 }, () => code(bad(new URL(keys), now, goodPrint))));
  assert.ok(all.every(c => c === "address_unreachable")); await code(bad(new URL(keys), now + 59, goodPrint)); assert.equal(asked, 1);
  await code(bad(new URL(keys), now + 61, goodPrint)); assert.equal(asked, 2);
  let many = 0; const junk = resolver({ allow: ["keys.example"], fetch: async () => { many++; return new Response('{"keys":[]}'); } });
  for (let i = 0; i < 200; i++) await code(junk(new URL(`${keys}/${i}`), now, goodPrint)); assert.equal(many, 30);
  const crowd = resolver({ allow: () => true, atOnce: 2, fetch: () => new Promise(r => setTimeout(() => r(new Response('{"keys":[]}')), 5)) });
  const codes = await Promise.all([1, 2, 3].map(i => code(crowd(new URL(`https://k${i}.example/k`), now, goodPrint)))); assert.deepEqual(codes, ["no refusal", "no refusal", "busy"]);
});
test("redirects, long, slow and misshapen answers are one refusal that doesn't say why", async () => {
  await resolver({ allow: () => true, fetch: async (_, options) => { assert.equal(options.redirect, "manual"); return new Response('{"keys":[]}'); } })(new URL(keys), now, goodPrint);
  const awake = setInterval(() => {}, 10), at = async get => { try { await resolver({ allow: () => true, fetch: get, milliseconds: 30 })(new URL(keys), now, goodPrint); return "none"; } catch (e) { return `${e.code}|${e.message}`; } };
  const said = new Set([
    await at(async () => new Response(null, { status: 302, headers: { location: "https://other.example/" } })), await at(async () => new Response("x".repeat(70000))),
    await at((_, { signal }) => new Promise((_, stop) => signal.addEventListener("abort", () => stop(signal.reason)))), await at(async () => new Response("[]")), await at(answers(Array(33).fill({})))]);
  clearInterval(awake); assert.equal(said.size, 1); assert.ok([...said][0].startsWith("address_unreachable|"));
});
test("a host that is down for a moment doesn't undo what it said", async () => {
  let up = true; const look = resolver({ allow: () => true, fetch: async () => up ? new Response(JSON.stringify({ keys: [good] })) : new Response(null, { status: 503 }) });
  assert.ok(await look(new URL(keys), now, goodPrint)); up = false;
  assert.equal(await look(new URL(keys), now + 61, "unknown"), null); assert.ok(await look(new URL(keys), now + 62, goodPrint)); assert.equal(await code(look(new URL(keys), now + 301, goodPrint)), "address_unreachable");
});
test("a listed key counts only inside its own dates, and a new one is found within a minute", async () => {
  const look = (list, at = now) => resolver({ allow: () => true, fetch: answers(list) })(new URL(keys), at, goodPrint);
  assert.deepEqual(await look([null, { kty: "RSA" }, { ...good, x: "AA" }, { ...good, kid: "anything", exp: now + 1 }]), good);
  assert.equal(await look([{ ...good, nbf: now + 1 }]), null); assert.equal(await look([{ ...good, exp: now }]), null); assert.equal(await look([{ ...good, use: "enc" }]), null);
  assert.ok(await look([{ ...good, exp: now + 9 }, { ...good, exp: now - 1 }]));
  let list = [{ ...good, exp: now + 10 }]; const held = resolver({ allow: () => true, fetch: async () => new Response(JSON.stringify({ keys: list })) });
  assert.ok(await held(new URL(keys), now, goodPrint)); assert.equal(await held(new URL(keys), now + 11, goodPrint), null);
  const { publicJwk } = await newKey(), print = await thumbprint(publicJwk); list = [publicJwk];
  assert.equal(await held(new URL(keys), now + 30, print), null); assert.deepEqual(await held(new URL(keys), now + 61, print), publicJwk);
});
test("an address has one spelling and no query", async () => {
  for (const same of ["https://Keys.example/%61gents/a%2f", "https://keys.example/agents/a%2F", "https://keys.example:443/x/../agents/%61%2f"]) assert.equal(addressOf(same).href, "https://keys.example/agents/a%2F");
  assert.equal(addressOf("https://keys.example").href, "https://keys.example/.well-known/http-message-signatures-directory");
  for (const bad of ["http://keys.example/k", "https://a:b@keys.example/k", "https://keys.example/k#a", "https://keys.example/k?user=a", "https://keys.example/k?", "https://keys.example./k", "keys.example", "https://keys.example/a|b", "https://keys.example/%%36%31", "https://keys.example/a%2"]) assert.throws(() => addressOf(bad), { code: "bad_address" }, bad);
});

// ── the two tools ──

function keysFolder(t) {
  const dir = mkdtempSync(join(tmpdir(), "symbolon ")), before = process.env.SYMBOLON_KEYS; process.env.SYMBOLON_KEYS = join(dir, "keys");
  t.after(() => { rmSync(dir, { recursive: true }); if (before === undefined) delete process.env.SYMBOLON_KEYS; else process.env.SYMBOLON_KEYS = before; });
  return { dir: process.env.SYMBOLON_KEYS, files: () => readdirSync(process.env.SYMBOLON_KEYS) };
}
async function serve(t, handler) {
  const server = createServer(handler); await new Promise(ok => server.listen(0, "127.0.0.1", ok)); t.after(() => { server.close(); server.closeAllConnections(); });
  return `http://127.0.0.1:${server.address().port}`;
}
test("the two tools meet over HTTP, and a lost answer costs nobody their key", async t => {
  const { dir, files } = keysFolder(t), home = await house(); t.after(home.close); const there = `${home.origin}/symbolon`;
  assert.equal((await run("return", there)).answer.kind, "no_key"); assert.equal((await run("look", there)).answer.kind, "offer"); assert.equal((await run("meet", there)).status, 201);
  const path = join(dir, files()[0]); assert.equal(statSync(path).mode & 0o777, 0o600); assert.equal(statSync(dir).mode & 0o777, 0o700);
  const old = readFileSync(path, "utf8"); assert.equal((await run("replace", there)).answer.effect, "applied");
  const next = readFileSync(path, "utf8"); assert.notEqual(next, old);
  writeFileSync(path, old); writeFileSync(`${path}.next`, next, { mode: 0o600 });                 // as if the house's answer had never come
  assert.equal((await run("return", there)).answer.met, true); assert.equal(readFileSync(path, "utf8"), next);
  assert.equal((await run("leave", there)).answer.effect, "applied"); assert.deepEqual(files(), []); assert.equal(home.store.size(), 0);
});
test("two houses under one host name never share a key", async t => {
  const { files } = keysFolder(t); let homes; const origin = await serve(t, async (req, res) => { const parts = []; for await (const p of req) parts.push(p); const a = await homes[req.url.split("/")[1]]({ method: req.method, url: req.url, headers: req.headers, body: Buffer.concat(parts) }); res.writeHead(a.status, a.headers).end(JSON.stringify(a.body)); });
  homes = Object.fromEntries(["alice", "bob"].map(name => [name, keeper({ origin, path: `/${name}/symbolon`, store: memoryStore() })]));
  const [a, b] = [await run("meet", `${origin}/alice/symbolon`), await run("meet", `${origin}/bob/symbolon`)]; assert.notEqual(a.answer.as.id, b.answer.as.id); assert.equal(files().length, 2);
  await run("leave", `${origin}/alice/symbolon`); assert.equal((await run("return", `${origin}/bob/symbolon`)).answer.met, true);
});
test("only this house, speaking of this key, can make the tool delete it", async t => {
  const { files } = keysFolder(t); let body = {}, status = 200; const there = `${await serve(t, (_, res) => res.writeHead(status, { "content-type": "application/json" }).end(typeof body === "string" ? body : JSON.stringify(body)))}/symbolon`;
  body = { schema_version: "xenia.symbolon/0.1", kind: "recognition", met: true }; await run("meet", there); assert.equal(files().length, 1);
  for (const lie of ["<!doctype html>hello", { hello: "a page" }, { schema_version: "xenia.symbolon/0.1", kind: "refusal", effect: "not_applied" }, { schema_version: "xenia.symbolon/0.1", kind: "recognition", met: false, as: { form: "key", id: "someone else" }, effect: "applied" }]) {
    body = lie; try { await run("leave", there); } catch { /* not a house */ } assert.equal(files().length, 1, JSON.stringify(lie));
  }
});
test("two first visits at once keep one key", async t => {
  const { files } = keysFolder(t), home = await house(); t.after(home.close);
  const both = await Promise.all([run("meet", `${home.origin}/symbolon`), run("meet", `${home.origin}/symbolon`)]); assert.equal(both[0].answer.as.id, both[1].answer.as.id); assert.equal(files().length, 1); assert.equal(home.store.size(), 1);
});
test("a leave that crosses a replace never loses the live key", async t => {
  const { files } = keysFolder(t), home = await house(); t.after(home.close); const there = `${home.origin}/symbolon`;
  for (let i = 0; i < 8; i++) { await run("meet", there); await Promise.all([run("replace", there), run("leave", there)]); assert.equal(files().length, home.store.size()); assert.equal(files().length, 0); }
});
test("a lock left by a dead command is cleared, and a stalled house doesn't hold the tool", { timeout: 20000 }, async t => {
  const { dir, files } = keysFolder(t), home = await house(); t.after(home.close); const there = `${home.origin}/symbolon`;
  await run("meet", there); writeFileSync(join(dir, `${files()[0]}.lock`), "999999999"); assert.equal((await run("return", there)).answer.met, true); assert.equal(files().length, 1);
  const stuck = await serve(t, (_, res) => { res.writeHead(200); res.write("{"); }), began = Date.now(); waitAtMost(400); t.after(() => waitAtMost(15000)); await assert.rejects(run("look", `${stuck}/symbolon`)); assert.ok(Date.now() - began < 5000);
  const away = await serve(t, (_, res) => res.writeHead(302, { location: there }).end()); await assert.rejects(run("look", `${away}/symbolon`), /points somewhere else/);
});
test("a key folder others can open is not used", async t => {
  const { dir, files } = keysFolder(t), home = await house(); t.after(home.close); mkdirSync(dir); chmodSync(dir, 0o755);
  await assert.rejects(run("meet", `${home.origin}/symbolon`), /others on this computer/); assert.deepEqual(files(), []); assert.equal(home.store.size(), 0);
  chmodSync(dir, 0o700); await run("meet", `${home.origin}/symbolon`); chmodSync(join(dir, files()[0]), 0o644); await assert.rejects(run("return", `${home.origin}/symbolon`), /others on this computer/);
});
test("the demo house survives broken requests", async t => {
  const home = await house(); t.after(home.close); const port = new URL(home.origin).port;
  const raw = (words, hangUp) => new Promise(done => { const s = connect(port, "127.0.0.1", () => { s.write(words); if (hangUp) setTimeout(() => { s.destroy(); done(""); }, 20); }); let got = ""; s.on("data", d => { got += d; if (!hangUp) { s.destroy(); done(got); } }); s.on("error", () => done(got)); s.on("close", () => done(got)); });
  assert.match(await raw("GET // HTTP/1.1\r\nHost: x\r\n\r\n"), / 404 /); assert.match(await raw("GET http:// HTTP/1.1\r\nHost: x\r\n\r\n"), / 4\d\d /);
  await raw("POST /symbolon HTTP/1.1\r\nHost: x\r\nContent-Length: 100\r\n\r\nshort", true); assert.match(await raw(`POST /symbolon HTTP/1.1\r\nHost: x\r\nContent-Length: 5000\r\n\r\n${"x".repeat(5000)}`), / 413 /);
  assert.equal((await fetch(`${home.origin}/symbolon`)).status, 200);
});
