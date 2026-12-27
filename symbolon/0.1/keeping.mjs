// SPDX-License-Identifier: MPL-2.0
//
// Symbolon 0.1 — the house's half. One address, four things a guest can do there:
//   look (GET, nothing signed)   what this is and what would be kept
//   return (GET, signed)         "have we met?"
//   meet / replace / leave (POST, signed)
// Give it somewhere to keep things and it answers. It never calls out, logs or sets a cookie.

import { SymbolonError, WINDOW, verify } from "./symbolon.mjs";

export const VERSION = "xenia.symbolon/0.1";
const DOCS = "https://github.com/cambridgetcg/xenia/tree/main/symbolon/0.1";
const NOT_ESTABLISHED = [
  "who or what the guest is, or that it is one being",
  "that the guest agreed to anything beyond the act it signed",
  "any permission: what a known guest may do here is decided elsewhere",
  "that whoever holds the key today is who held it before",
];

/**
 * A store needs four functions, any of which may be async:
 *   get(id)            the record, or null
 *   put(id, record)
 *   drop(id)           true when there was something to delete
 *   once(token, until) true the first time a token is seen, false after; may forget it after `until`
 * `once` is what stops a captured act being played twice. If the store can answer wrongly when two
 * requests arrive together, say so in `notes`.
 *
 * `onLeave(id)` may delete what else the house holds for the guest, and returns
 * { deleted: [...], kept: [{ what, why, until }] }.
 */
export function keeper({ origin, path = "/symbolon", store, resolve, onLeave, onReplace, notes = [], clock = () => Date.now() / 1000 }) {
  const here = origin + path;
  const accepts = resolve ? ["key", "address"] : ["key"];
  const reply = (status, body, headers = {}) => ({
    status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", vary: "Accept, Signature, Signature-Input, Signature-Key, Signature-Agent", ...headers },
    body: { schema_version: VERSION, ...body },
  });
  const refuse = (status, code, detail, effect = "not_applied") => reply(status, {
    kind: "refusal", code, detail, effect,
    next: { rel: "how-it-works", method: "GET", href: here },
  }, status === 401 ? { "accept-signature": `sig=("@method" "@target-uri" "content-digest" "signature-key");created;expires;nonce;tag="xenia-symbolon"`, "accept-signature-scheme": "hwk" } : {});

  const offer = () => reply(200, {
    kind: "offer", house: origin, address: here,
    in_short: "You can come and go here unsigned. If you want this house to know you next time, sign with a key you made.",
    needed_for_reading: false,
    accepts,
    how: {
      sign: `RFC 9421 over @method, @target-uri, any body (content-digest) and your key; at most ${WINDOW} seconds; a fresh nonce each time`,
      key: 'Signature-Key: sig=hwk;kty="OKP";crv="Ed25519";x="…";alg="Ed25519" with tag="xenia-symbolon". Make a new key for each house and no two houses can compare notes.',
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
      { what: "a used nonce", why: "so nobody can repeat an act of yours", until: `at most ${WINDOW} seconds` },
    ],
    notes, not_established: NOT_ESTABLISHED,
  });

  const day = () => new Date(clock() * 1000).toISOString().slice(0, 10);
  const seen = (guest, record, more = {}) => ({
    kind: "recognition", met: Boolean(record), as: { form: guest.form, id: guest.id }, ...(record ? { since: record.since } : {}), ...more,
    not_established: NOT_ESTABLISHED,
  });

  /** request: { method, url, headers, body } with body as bytes or text. Returns { status, headers, body }. */
  return async function symbolon(request) {
    const method = String(request.method).toUpperCase();
    if (!["GET", "HEAD", "POST"].includes(method)) {
      const answer = refuse(405, "method", "this address takes GET and POST");
      answer.headers.allow = "GET, HEAD, POST";
      return answer;
    }
    let guests;
    try { ({ guests } = await verify(request, { origin, resolve, now: clock() })); }
    catch (error) {
      if (!(error instanceof SymbolonError)) throw error;
      return refuse(401, error.code, error.message);
    }
    const [guest, next] = guests;
    if (method !== "POST") {
      if (!guest) return offer();
      if (next || guest.binds !== "request") return refuse(401, "too_loose", "to ask whether we have met, sign this exact request once");
      return reply(200, seen(guest, await store.get(guest.id)));
    }

    if (!guest) return refuse(401, "unsigned", "meeting, replacing and leaving are signed; reading is not");
    let act;
    try { act = JSON.parse(typeof request.body === "string" ? request.body : new TextDecoder().decode(request.body ?? new Uint8Array())); } catch { act = null; }
    if (act === null || typeof act !== "object" || Object.keys(act).join() !== "act" || !["meet", "replace", "leave"].includes(act.act))
      return refuse(422, "act", 'the body is one of {"act":"meet"}, {"act":"replace"}, {"act":"leave"}');
    for (const g of guests) {
      if (g.binds !== "request" || g.expires - g.created > WINDOW || !g.nonce || g.nonce.length < 16)
        return refuse(401, "too_loose", `an act is signed over this exact request, with a nonce, for at most ${WINDOW} seconds`);
    }
    if (act.act === "replace" ? !(next && guest.form === "key" && next.form === "key" && guest.label === "sig" && next.label === "next") : next)
      return refuse(422, "signatures", act.act === "replace" ? "replace is signed twice: sig by the key you had, next by the key you want" : "this act takes one signature");
    for (const g of guests) if (!await store.once(`${g.id} ${g.nonce}`, g.expires)) return refuse(409, "seen_before", "this exact act already arrived once; sign a new one", "unknown");

    const record = await store.get(guest.id);
    if (act.act === "meet") {
      if (record) return reply(200, seen(guest, record, { effect: "not_applied", detail: "we had already met" }));
      const fresh = { since: day() };
      await store.put(guest.id, fresh);
      return reply(201, seen(guest, fresh, { effect: "applied" }));
    }
    if (act.act === "replace") {
      if (guest.id === next.id) return refuse(422, "same_key", "the new key is the old key");
      if (!record) return refuse(404, "not_met", "there is nothing here to move to a new key");
      if (await store.get(next.id)) return refuse(409, "taken", "the new key already stands for a guest here");
      await store.put(next.id, record);
      await onReplace?.(guest.id, next.id);
      await store.drop(guest.id);
      return reply(200, seen(next, record, { effect: "applied", detail: "the old key no longer opens anything here" }));
    }
    const other = await onLeave?.(guest.id) ?? { deleted: [], kept: [] };
    const had = await store.drop(guest.id);
    return reply(200, {
      ...seen(guest, null), effect: had ? "applied" : "not_applied",
      deleted: [...(had ? ["your key's thumbprint or address", "the day we met"] : []), ...other.deleted],
      kept: [{ what: "this act's nonce", why: "so it cannot be repeated", until: `at most ${WINDOW} seconds` }, ...other.kept],
    });
  };
}

/** Keeps everything in this process and forgets it when the process ends. For trying things out and for tests. */
export function memoryStore({ clock = () => Date.now() / 1000 } = {}) {
  const records = new Map(), used = new Map();
  return {
    get: id => records.get(id) ?? null, put: (id, record) => void records.set(id, record), drop: id => records.delete(id),
    once(token, until) {
      const now = clock(); for (const [k, v] of used) if (v <= now) used.delete(k);
      if (used.has(token)) return false; used.set(token, until); return true;
    },
    size: () => records.size,
  };
}
