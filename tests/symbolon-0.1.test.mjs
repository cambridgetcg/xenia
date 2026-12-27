// SPDX-License-Identifier: MPL-2.0
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { run } from "../symbolon/0.1/guest.mjs";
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
test("the small-order vector is a real forgery: a plain Ed25519 check lets it through", async () => {
  const { headers } = vector("small-order-key").request, x = Buffer.from(headers["signature-key"].match(/x="([^"]+)"/)[1], "base64url");
  const key = await crypto.subtle.importKey("raw", x, { name: "Ed25519" }, false, ["verify"]);
  assert.equal(await crypto.subtle.verify({ name: "Ed25519" }, key, Buffer.from(headers.signature.slice(5, -1), "base64"), Buffer.from("any words at all")), true);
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
  const members = Array.from({ length: 400 }, (_, i) => `a${i}=1`).join(", "), covered = Array.from({ length: 400 }, (_, i) => `"signature-key";key="a${i}"`).join(" ");
  const request = { method: "GET", url, headers: { "signature-key": members, "signature-input": `sig=("@target-uri" ${covered});created=${now};expires=${now + 9};tag="xenia-symbolon"`, signature: "sig=:AA==:" } };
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
test("a guest who never met leaves no trace by leaving or replacing", async () => {
  const { send, store } = setup();
  assert.equal((await send("leave", { key: await fresh() })).body.effect, "not_applied");
  assert.equal((await send("replace", { key: await fresh(), also: await fresh() })).body.code, "not_met");
  assert.equal(store.remembered().length, 0);
});
test("an act works once, even if someone else sends it again", async () => {
  const { send, answer, store } = setup(), key = await fresh();
  const met = await send("meet", { key }); await send("leave", { key });
  const again = await answer(met.sent); assert.equal(again.status, 409); assert.equal(again.body.code, "seen_before"); assert.equal(store.size(), 0);
});
test("an act sent again at its very last moment, to a slow store, still works once", async () => {
  const { send, answer, store, wait } = setup({ store: clock => { const m = memoryStore({ clock }); return { ...m, once: async (...a) => { wait(m.slow ?? 0); return m.once(...a); }, slowly: s => { m.slow = s; } }; } }), key = await fresh();
  await send("meet", { key }); const left = await send("leave", { key }); await send("meet", { key });
  wait(59.9); store.slowly(2);
  const again = await answer(left.sent); assert.equal(again.body.code, "seen_before"); assert.equal(store.size(), 1);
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
test("a listed key counts only inside its own dates, and a new one is found within a minute", async () => {
  const look = (list, at = now) => resolver({ allow: () => true, fetch: answers(list) })(new URL(keys), at, goodPrint);
  assert.deepEqual(await look([null, { kty: "RSA" }, { ...good, x: "AA" }, { ...good, kid: "anything", exp: now + 1 }]), good);
  assert.equal(await look([{ ...good, nbf: now + 1 }]), null); assert.equal(await look([{ ...good, exp: now }]), null); assert.equal(await look([{ ...good, use: "enc" }]), null);
  let list = [{ ...good, exp: now + 10 }]; const held = resolver({ allow: () => true, fetch: async () => new Response(JSON.stringify({ keys: list })) });
  assert.ok(await held(new URL(keys), now, goodPrint)); assert.equal(await held(new URL(keys), now + 11, goodPrint), null);
  const { publicJwk } = await newKey(), print = await thumbprint(publicJwk); list = [publicJwk];
  assert.equal(await held(new URL(keys), now + 30, print), null); assert.deepEqual(await held(new URL(keys), now + 61, print), publicJwk);
});
test("an address has one spelling and no query", async () => {
  for (const same of ["https://Keys.example/%61gents/a%2f", "https://keys.example/agents/a%2F", "https://keys.example:443/x/../agents/%61%2f"]) assert.equal(addressOf(same).href, "https://keys.example/agents/a%2F");
  assert.equal(addressOf("https://keys.example").href, "https://keys.example/.well-known/http-message-signatures-directory");
  for (const bad of ["http://keys.example/k", "https://a:b@keys.example/k", "https://keys.example/k#a", "https://keys.example/k?user=a", "https://keys.example/k?", "https://keys.example./k", "keys.example"]) assert.throws(() => addressOf(bad), { code: "bad_address" }, bad);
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
  writeFileSync(path, old); writeFileSync(`${path}.next`, next);                 // as if the house's answer had never come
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
test("a key folder others can open is not used", async t => {
  const { dir, files } = keysFolder(t), home = await house(); t.after(home.close); mkdirSync(dir); chmodSync(dir, 0o755);
  await assert.rejects(run("meet", `${home.origin}/symbolon`), /others on this computer/); assert.deepEqual(files(), []); assert.equal(home.store.size(), 0);
});
test("the demo house survives broken requests", async t => {
  const home = await house(); t.after(home.close); const port = new URL(home.origin).port;
  const raw = (words, hangUp) => new Promise(done => { const s = connect(port, "127.0.0.1", () => { s.write(words); if (hangUp) setTimeout(() => { s.destroy(); done(""); }, 20); }); let got = ""; s.on("data", d => { got += d; if (!hangUp) { s.destroy(); done(got); } }); s.on("error", () => done(got)); s.on("close", () => done(got)); });
  assert.match(await raw("GET // HTTP/1.1\r\nHost: x\r\n\r\n"), / 404 /); assert.match(await raw("GET http:// HTTP/1.1\r\nHost: x\r\n\r\n"), / 4\d\d /);
  await raw("POST /symbolon HTTP/1.1\r\nHost: x\r\nContent-Length: 100\r\n\r\nshort", true); assert.match(await raw(`POST /symbolon HTTP/1.1\r\nHost: x\r\nContent-Length: 5000\r\n\r\n${"x".repeat(5000)}`), / 413 /);
  assert.equal((await fetch(`${home.origin}/symbolon`)).status, 200);
});
