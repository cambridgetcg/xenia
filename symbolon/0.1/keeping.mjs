// SPDX-License-Identifier: MPL-2.0
//
// Symbolon 0.1 — the house's half. One address, five answers:
//   look (GET, unsigned)             what this is and what would be kept
//   return (GET, signed)             "have we met?"
//   meet / replace / leave (POST, signed)
// Give it somewhere to keep things and it answers. It logs nothing, sets no cookie, and calls out only
// through `resolve`, if you give it one.

import { SymbolonError, WINDOW, verify } from "./symbolon.mjs";

export const VERSION = "xenia.symbolon/0.1";
const DOCS = "https://github.com/cambridgetcg/xenia/tree/main/symbolon/0.1";
const NONCE = "a hash of each act you signed";
const MARGIN = 30;                             // seconds a used act is remembered past its own end
const NOT_ESTABLISHED = [
  "who or what the guest is, or that it is one being",
  "that the guest agreed to anything beyond the act it signed",
  "any permission: what a known guest may do here is decided elsewhere",
  "that whoever holds the key today is who held it before",
];

/**
 * A store has five functions, any of which may be async. Each must be one step: two requests that
 * arrive together must not both see the state from before. If your storage can't promise that
 * (Workers KV can't), say in `notes` what can go wrong.
 *
 *   get(id)             the record, or null
 *   add(id, record)     "added", "there" (one was there; nothing changed) or "full" (no room; nothing changed)
 *   move(from, to)      "moved", "absent" (nothing at from) or "taken" (something at to), all or nothing.
 *                       Whatever else the house holds under `from` moves in the same step.
 *   drop(id)            null if there was nothing, else { deleted: [...], kept: [{ what, why, until }] }
 *                       for whatever else went or stayed. Both lists may be left out.
 *   once(token, until)  true the first time a token is seen and false after. It must remember until
 *                       `until` and forget soon after.
 *
 * Anyone can make any number of keys and acts. A house open to the world needs a limit on the guests it
 * keeps, and in front of this a limit on how many acts one sender may send.
 */
export function keeper({ origin, path = "/symbolon", store, resolve, notes = [], clock = () => Date.now() / 1000 }) {
  const here = origin + path;
  const reply = (status, body, headers = {}) => ({
    status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers },
    body: { schema_version: VERSION, ...body },
  });
  const refuse = (status, code, detail, { effect = "not_applied", ...headers } = {}) =>
    reply(status, { kind: "refusal", code, detail, effect, next: { rel: "how-it-works", method: "GET", href: here } }, headers);
  const wanted = label => `${label}=("@method" "@target-uri" "content-digest" "signature-key");created;expires;nonce="${crypto.randomUUID()}";tag="xenia-symbolon"`;
  const unsigned = (code, detail, labels = ["sig"]) => refuse(403, code, detail, { "accept-signature": labels.map(wanted).join(", ") });

  const offer = signature => reply(200, {
    kind: "offer", house: origin, address: here, ...(signature ? { signature } : {}),
    in_short: "You can come and go here unsigned. If you want this house to know you next time, sign with a key you made.",
    needed_for_reading: false,
    accepts: resolve ? ["key", "address"] : ["key"],
    how: {
      sign: `RFC 9421 over @method, @target-uri, any body (content-digest) and your key; for at most ${WINDOW} seconds; a fresh nonce each time`,
      key: 'Signature-Key: sig=hwk;kty="OKP";crv="Ed25519";x="…";alg="Ed25519" with tag="xenia-symbolon". Make a new key for each house and the keys alone won\'t link you.',
      ...(resolve ? { address: 'Signature-Agent: sig="https://…" with tag="web-bot-auth". The same name everywhere, so houses can compare notes.' } : {}),
      docs: DOCS,
    },
    acts: {
      return: { method: "GET", signed: true, does: "says whether we have met; writes nothing" },
      meet: { method: "POST", signed: true, body: { act: "meet" }, does: "this house keeps its half" },
      replace: { method: "POST", signed: "by the old key as sig and the new key as next", body: { act: "replace" }, does: "the new key stands where the old one stood" },
      leave: { method: "POST", signed: true, body: { act: "leave" }, does: "this house drops its half; no reason needed" },
    },
    keeps: [
      { what: "the thumbprint of your key, or your address", why: "to know you again", until: "you leave" },
      { what: "the day we met", why: "to answer when you ask", until: "you leave" },
      { what: NONCE, why: "so nobody can repeat it", until: "six minutes at most" },
      ...(resolve ? [{ what: "a copy of the keys an address lists", why: "so as not to ask it each time", until: "five minutes, or the next time an address is looked up after that" }] : []),
    ],
    if_you_lose_the_key: "We can't know you again without it, and whoever has it can replace it or leave in your place.",
    notes, not_established: NOT_ESTABLISHED,
  });
  const recognised = (guest, record, more = {}) => ({
    kind: "recognition", met: Boolean(record), as: { form: guest.form, id: guest.id }, ...(record ? { since: record.since } : {}), ...more,
    not_established: NOT_ESTABLISHED,
  });

  /** Is this signature good enough to ask or act with? Returns what is missing, or null. */
  const loose = g => g.binds !== "request" ? "it covers this house but not this exact request"
    : g.expires - g.created > WINDOW ? `it lives longer than ${WINDOW} seconds`
    : !g.nonce || g.nonce.length < 16 ? "it has no nonce of 16 characters or more" : null;

  /** request: { method, url, headers, body } with body as bytes or text. Returns { status, headers, body }. */
  return async function symbolon(request) {
    const method = String(request.method).toUpperCase(), reading = method === "GET" || method === "HEAD";
    if (!reading && method !== "POST") return refuse(405, "method", "this address takes GET and POST", { allow: "GET, HEAD, POST" });
    let guests = [], skipped = [], trouble = null;
    try { ({ guests, skipped } = await verify(request, { origin, resolve, now: clock() })); }
    catch (error) {
      if (!(error instanceof SymbolonError)) throw error;
      trouble = { code: error.code, detail: error.message };
    }
    if (!trouble && !guests.length && skipped.length) trouble = { code: skipped[0].code, detail: "this house doesn't look addresses up; the bare-key form works here" };
    const [guest, next] = guests;

    const lost = !guests.length && !skipped.length && !trouble && /=\s*hwk\b/.test(header(request.headers, "signature-key") ?? "");
    if (lost) trouble = { code: "incomplete", detail: "a key arrived, but no signature made for a house like this one" };
    if (reading) {
      // Whatever arrived, the page stays readable. A signature that can't be used is named, not punished.
      if (trouble) return offer({ used: false, ...trouble });
      if (!guest) return offer();
      const why = next ? "it is signed twice" : loose(guest);
      if (why) return offer({ used: false, code: "too_loose", detail: `the signature holds, but ${why}, so it isn't enough to ask whether we have met`, as: { form: guest.form, id: guest.id } });
      return reply(200, recognised(guest, await store.get(guest.id), skipped.length ? { not_read: skipped } : {}));
    }

    if (trouble) return unsigned(trouble.code, trouble.detail);
    if (!guest) return unsigned("unsigned", "meeting, replacing and leaving are signed; reading is not");
    let act; try { act = JSON.parse(typeof request.body === "string" ? request.body : new TextDecoder().decode(request.body ?? new Uint8Array())); } catch { act = null; }
    if (act === null || typeof act !== "object" || Object.keys(act).join() !== "act" || !["meet", "replace", "leave"].includes(act.act))
      return refuse(422, "act", 'the body is one of {"act":"meet"}, {"act":"replace"}, {"act":"leave"}');
    const labels = act.act === "replace" ? ["sig", "next"] : ["sig"];
    for (const g of guests) if (loose(g)) return unsigned("too_loose", `an act needs more: ${loose(g)}`, labels);
    const twice = next && guest.form === "key" && next.form === "key" && guests.map(g => g.label).sort().join() === "next,sig";
    if (act.act === "replace" ? !twice : next)
      return refuse(422, "signatures", act.act === "replace" ? "replace is signed twice: sig by the key you had, next by the key you want" : "this act takes one signature");

    const same = act.act === "replace" && guest.id === next.id;
    if (same) return refuse(422, "same_key", "the new key is the old key");

    // Every sound act is used up here, before anyone looks at what it would do. One that does nothing
    // today could do something in a minute, if somebody kept a copy.
    for (const g of guests) {
      if (!await store.once(await hash(`${g.id} ${g.nonce}`), g.expires + MARGIN)) return refuse(409, "seen_before", "this exact act already arrived once; sign a new one", { effect: "unknown" });
    }
    if (guests.some(g => g.expires <= clock())) return unsigned("expired", "this signature ran out while it was being checked; sign again", labels);

    if (act.act === "meet") {
      const record = { since: new Date(clock() * 1000).toISOString().slice(0, 10) };
      const how = await store.add(guest.id, record);
      if (how === "added") return reply(201, recognised(guest, record, { effect: "applied" }));
      if (how === "full") return refuse(503, "full", "this house can't keep any more guests now; you are welcome as a stranger");
      if (how !== "there") throw new Error(`the store's add() answered ${how}`);
      return reply(200, recognised(guest, await store.get(guest.id), { effect: "not_applied", detail: "we had already met" }));
    }

    if (act.act === "replace") {
      const old = guests.find(g => g.label === "sig"), fresh = guests.find(g => g.label === "next");
      const how = await store.move(old.id, fresh.id);
      if (how === "absent") return refuse(404, "not_met", "there is nothing here to move to a new key");
      if (how === "taken") return refuse(409, "taken", "the new key already stands for a guest here");
      if (how !== "moved") throw new Error(`the store's move() answered ${how}`);
      return reply(200, recognised(fresh, await store.get(fresh.id), { effect: "applied", detail: "the old key no longer opens anything here" }));
    }

    const gone = await store.drop(guest.id);
    return reply(200, {
      ...recognised(guest, null, gone ? { effect: "applied" } : { effect: "not_applied", detail: "there was nothing here under this key" }),
      deleted: gone ? ["your key's thumbprint or address", "the day we met", ...gone.deleted ?? []] : [],
      kept: [
        { what: NONCE + " lately, this one included", why: "so nobody can repeat it", until: "six minutes at most" },
        ...(guest.form === "address" ? [{ what: "a copy of your address and the keys it lists", why: "so as not to ask it each time", until: "five minutes, or the next time an address is looked up after that" }] : []),
        ...gone?.kept ?? [],
      ],
    });
  };
}
const header = (headers, name) => typeof headers?.get === "function" ? headers.get(name) : Object.entries(headers ?? {}).find(([k]) => k.toLowerCase() === name)?.[1];

async function hash(value) {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
  return Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
}

/** Keeps everything in this process and forgets it when the process ends. For trying things out and for tests. */
export function memoryStore({ clock = () => Date.now() / 1000, most = 1000 } = {}) {
  const records = new Map(), used = new Map();
  const forget = () => { const now = clock(); for (const [k, v] of used) if (v <= now) used.delete(k); };
  return {
    get(id) { forget(); return records.get(id) ?? null; },
    add(id, record) { if (records.has(id)) return "there"; if (records.size >= most) return "full"; records.set(id, record); return "added"; },
    move(from, to) {
      if (!records.has(from)) return "absent"; if (records.has(to)) return "taken";
      records.set(to, records.get(from)); records.delete(from); return "moved";
    },
    drop: id => records.delete(id) ? {} : null,
    once(token, until) { forget(); if (used.has(token)) return false; used.set(token, until); return true; },
    size: () => records.size, remembered: () => [...records.keys(), ...used.keys()],
  };
}
