// SPDX-License-Identifier: MPL-2.0
//
// Symbolon 0.1 — sign a request with a key you hold, and check one that arrives.
// No dependencies. Uses only Web APIs, so it runs in Node 22+, Workers, Deno, Bun and browsers.
// What the words mean is in README.md beside this file.

export const TAG_KEY = "xenia-symbolon";      // the bare-key form
export const TAG_ADDRESS = "web-bot-auth";    // the address form (IETF draft of that name)
export const WINDOW = 300;                    // seconds an act may live
export const HOST_WINDOW = 86400;             // seconds a host-only signature may live
export const SKEW = 30;                       // seconds a guest's clock may run ahead
export const DIRECTORY_PATH = "/.well-known/http-message-signatures-directory";
export const DIRECTORY_TYPE = "application/http-message-signatures-directory+json";

const SPKI_ED25519 = { name: "Ed25519" };
const text = new TextEncoder();

/** A refusal with a short code a program can read and a sentence a reader can use. */
export class SymbolonError extends Error {
  constructor(code, message) { super(message); this.name = "SymbolonError"; this.code = code; }
}
const no = (code, message) => { throw new SymbolonError(code, message); };

// ── bytes ───────────────────────────────────────────────────────────────────

const toB64 = bytes => { let s = ""; for (const b of bytes) s += String.fromCharCode(b); return btoa(s); };
const toB64url = bytes => toB64(bytes).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
function fromB64(value, code) {
  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) no(code, "not padded base64");
  const bytes = Uint8Array.from(atob(value), c => c.charCodeAt(0));
  if (toB64(bytes) !== value) no(code, "base64 with stray bits");
  return bytes;
}
function fromB64url(value, code) {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]+$/.test(value) || value.length % 4 === 1) no(code, "not unpadded base64url");
  const plain = value.replaceAll("-", "+").replaceAll("_", "/");
  return fromB64(plain + "=".repeat((4 - plain.length % 4) % 4), code);
}
const sha256 = async bytes => new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));

// ── keys ────────────────────────────────────────────────────────────────────

// Points of small order, as little-endian hex with the sign bit cleared. Anyone can sign for these.
const SMALL_ORDER = new Set([
  "0000000000000000000000000000000000000000000000000000000000000000",
  "0100000000000000000000000000000000000000000000000000000000000000",
  "26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc05",
  "c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac037a",
  "ecffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f",
]);

/** The 32 raw bytes of an Ed25519 public key, or a refusal. */
export function publicBytes(jwk) {
  if (jwk?.kty !== "OKP" || jwk?.crv !== "Ed25519") no("unsupported_key", "Symbolon 0.1 uses Ed25519 keys only");
  const raw = fromB64url(jwk.x, "bad_key");
  if (raw.length !== 32) no("bad_key", "an Ed25519 public key is 32 bytes");
  const y = raw.slice(); y[31] &= 0x7f;
  const hex = Array.from(y, b => b.toString(16).padStart(2, "0")).join("");
  // y must be below p = 2^255 - 19, so there is one spelling for each key.
  if (y[31] === 0x7f && y[0] >= 0xed && y.subarray(1, 31).every(b => b === 0xff)) no("bad_key", "key is not in canonical form");
  if (SMALL_ORDER.has(hex)) no("bad_key", "this key proves nothing: anyone can sign for it");
  return raw;
}

/** RFC 7638 thumbprint: one short name for one public key. */
export async function thumbprint(jwk) {
  const x = toB64url(publicBytes(jwk));
  return toB64url(await sha256(text.encode(`{"crv":"Ed25519","kty":"OKP","x":"${x}"}`)));
}
export const keyId = print => `urn:ietf:params:oauth:jwk-thumbprint:sha-256:${print}`;

/** A new key pair as JWKs. Keep `privateJwk` where only you can read it. */
export async function newKey() {
  const pair = await crypto.subtle.generateKey(SPKI_ED25519, true, ["sign", "verify"]);
  const { kty, crv, x, d } = await crypto.subtle.exportKey("jwk", pair.privateKey);
  return { privateJwk: { kty, crv, x, d }, publicJwk: { kty, crv, x } };
}

// ── structured fields (RFC 9651), the part signatures need ──────────────────

function reader(input) {
  let at = 0;
  const bad = why => no("bad_header", `${why} at character ${at + 1}`);
  const spaces = () => { while (input[at] === " ") at++; };
  const blanks = () => { while (input[at] === " " || input[at] === "\t") at++; };
  const take = (pattern, why) => {
    pattern.lastIndex = at; const m = pattern.exec(input);
    if (!m) bad(why); at = pattern.lastIndex; return m[0];
  };
  const key = () => take(/[a-z*][a-z0-9_\-.*]*/y, "expected a key");
  function bare() {
    const c = input[at];
    if (c === '"') {
      const raw = take(/"(?:[ !#-[\]-~]|\\["\\])*"/y, "unreadable string");
      return { type: "string", value: raw.slice(1, -1).replace(/\\(["\\])/g, "$1") };
    }
    if (c === ":") return { type: "bytes", value: fromB64(take(/:[A-Za-z0-9+/=]*:/y, "unreadable bytes").slice(1, -1), "bad_header") };
    if (c === "?") return { type: "boolean", value: take(/\?[01]/y, "unreadable boolean") === "?1" };
    if (c === "-" || (c >= "0" && c <= "9")) {
      const n = take(/-?[0-9]{1,15}(?![0-9.])/y, "expected a whole number");
      return { type: "integer", value: Number(n) };
    }
    return { type: "token", value: take(/[A-Za-z*][A-Za-z0-9:/!#$%&'*+\-.^_`|~]*/y, "unreadable value") };
  }
  function params() {
    const out = new Map();
    while (input[at] === ";") {
      at++; spaces(); const name = key();
      if (out.has(name)) bad(`parameter ${name} twice`);
      let value = { type: "boolean", value: true };
      if (input[at] === "=") { at++; value = bare(); }
      out.set(name, value);
    }
    return out;
  }
  function member() {
    if (input[at] !== "(") { const item = bare(); return { ...item, params: params() }; }
    at++; const items = [];
    for (;;) {
      spaces();
      if (input[at] === ")") { at++; break; }
      if (at >= input.length) bad("list not closed");
      const item = bare(); items.push({ ...item, params: params() });
      if (input[at] !== " " && input[at] !== ")") bad("expected a space or )");
    }
    return { type: "list", items, params: params() };
  }
  return {
    dictionary() {
      const out = new Map(); spaces();
      while (at < input.length) {
        const name = key();
        // RFC 9651 lets the last one win. Two answers to "who signed this" is one too many here.
        if (out.has(name)) bad(`${name} given twice`);
        if (input[at] === "=") { at++; out.set(name, member()); }
        else out.set(name, { type: "boolean", value: true, params: params() });
        blanks(); if (at >= input.length) break;
        if (input[at] !== ",") bad("expected a comma"); at++; blanks();
        if (at >= input.length) bad("nothing after the comma");
      }
      return out;
    },
    item() { spaces(); const item = bare(); const out = { ...item, params: params() }; spaces(); if (at < input.length) bad("something left over"); return out; },
  };
}
const quote = value => /^[ -~]*$/.test(value) ? `"${value.replace(/(["\\])/g, "\\$1")}"` : no("bad_header", "text outside ASCII");
const writeBare = ({ type, value }) =>
  type === "string" ? quote(value) : type === "bytes" ? `:${toB64(value)}:` : type === "boolean" ? (value ? "?1" : "?0") : String(value);
const writeParams = params => [...params].map(([k, v]) => v.type === "boolean" && v.value ? `;${k}` : `;${k}=${writeBare(v)}`).join("");
const writeItem = item => writeBare(item) + writeParams(item.params);
const writeList = list => `(${list.items.map(writeItem).join(" ")})${writeParams(list.params)}`;

// ── the bytes that are signed (RFC 9421, section 2.5) ───────────────────────

const headerOf = (headers, name) => {
  const value = typeof headers?.get === "function" ? headers.get(name)
    : Object.entries(headers ?? {}).find(([k]) => k.toLowerCase() === name)?.[1];
  return value == null ? null : String(value).trim();
};
const digestOf = async body => `sha-256=:${toB64(await sha256(body))}:`;

function component(item, message) {
  const { value: name, params } = item;
  if (item.type !== "string") no("bad_header", "covered components are quoted strings");
  if (name.startsWith("@")) {
    if (params.size) no("unsupported_component", `${name} with parameters`);
    const { url } = message;
    switch (name) {
      case "@method": return message.method;
      case "@target-uri": return url.origin + url.pathname + url.search;
      case "@authority": return url.host;
      case "@scheme": return url.protocol.slice(0, -1);
      case "@path": return url.pathname;
      case "@query": return url.search || "?";
      default: return no("unsupported_component", `${name} is not used here`);
    }
  }
  if (name !== name.toLowerCase()) no("bad_header", "header names are written in lower case");
  const value = headerOf(message.headers, name);
  if (value === null) no("missing_component", `the signature covers ${name}, which did not arrive`);
  if (!params.size) return value;
  const wanted = params.get("key");
  if (params.size !== 1 || wanted?.type !== "string") no("unsupported_component", `${name} with parameters other than key`);
  const member = reader(value).dictionary().get(wanted.value);
  if (!member) no("missing_component", `${name} has no member ${wanted.value}`);
  return member.type === "list" ? writeList(member) : writeItem(member);
}

function signatureBase(list, message) {
  const seen = new Set(); const lines = [];
  for (const item of list.items) {
    const id = writeItem(item);
    if (seen.has(id)) no("bad_header", `${id} covered twice`);
    seen.add(id); lines.push(`${id}: ${component(item, message)}`);
  }
  lines.push(`"@signature-params": ${writeList(list)}`);
  return { bytes: text.encode(lines.join("\n")), covered: seen };
}

function messageOf(request, origin) {
  const url = new URL(request.url, origin);
  // The house knows its own name. What the request calls itself is not asked.
  const base = new URL(origin ?? url.origin);
  return {
    method: String(request.method ?? "GET").toUpperCase(),
    url: new URL(base.origin + url.pathname + url.search),
    headers: request.headers,
    body: request.body ? (typeof request.body === "string" ? text.encode(request.body) : new Uint8Array(request.body)) : new Uint8Array(),
  };
}

// ── the guest's side ────────────────────────────────────────────────────────

/**
 * Headers that let one house, for one request, see that you hold a key.
 * Give `address` (an https URL that lists your public key) to be known by that name instead.
 * `also` is a second private key that signs beside the first; it is how a key is replaced.
 */
export async function sign(request, { key, address, also, now = Date.now() / 1000, seconds = 60, nonce } = {}) {
  const message = messageOf(request);
  if (message.url.protocol !== "https:" && !/^(localhost|127\.\d+\.\d+\.\d+|\[::1\])$/.test(message.url.hostname)) no("insecure_url", "sign only for https addresses");
  if (address && also) no("not_together", "an address replaces its own keys; `also` is for the bare-key form");
  const created = Math.floor(now), headers = {};
  if (message.body.length) headers["content-digest"] = await digestOf(message.body);
  const signers = also ? [["sig", key], ["next", also]] : [["sig", key]];
  if (address) headers["signature-agent"] = `sig=${quote(new URL(address).href)}`;
  else headers["signature-key"] = signers.map(([label, jwk]) => `${label}=hwk;kty="OKP";crv="Ed25519";x="${toB64url(publicBytes(jwk))}";alg="Ed25519"`).join(", ");

  const string = value => ({ type: "string", value, params: new Map() });
  const inputs = [], signatures = [];
  for (const [label, jwk] of signers) {
    const items = [string("@method"), string("@target-uri")];
    if (message.body.length) items.push(string("content-digest"));
    items.push(address ? { ...string("signature-agent"), params: new Map([["key", string(label)]]) } : string("signature-key"));
    const params = new Map([
      ["created", { type: "integer", value: created }],
      ["expires", { type: "integer", value: created + seconds }],
      ["nonce", string(nonce ?? toB64url(crypto.getRandomValues(new Uint8Array(16))))],
    ]);
    if (address) { params.set("keyid", string(await thumbprint(jwk))); params.set("alg", string("ed25519")); }
    params.set("tag", string(address ? TAG_ADDRESS : TAG_KEY));
    const list = { type: "list", items, params };
    const { bytes } = signatureBase(list, { ...message, headers });
    const secret = await crypto.subtle.importKey("jwk", { kty: "OKP", crv: "Ed25519", x: jwk.x, d: jwk.d }, SPKI_ED25519, false, ["sign"]);
    inputs.push(`${label}=${writeList(list)}`);
    signatures.push(`${label}=:${toB64(new Uint8Array(await crypto.subtle.sign(SPKI_ED25519, secret, bytes)))}:`);
  }
  headers["signature-input"] = inputs.join(", ");
  headers.signature = signatures.join(", ");
  return headers;
}

// ── the house's side ────────────────────────────────────────────────────────

/**
 * Who, if anyone, signed this request.
 *
 * Returns { guests: [] } for a stranger, which is a complete answer and not a failure.
 * Throws SymbolonError when a signature of ours is present and does not hold.
 * Each guest carries `binds`: "request" when the signature covers this exact request, or
 * "host" when it covers less and could be sent again to other pages of this house.
 *
 * `origin` is the house's own https origin, from its settings and never from the request.
 * `resolve` turns an address into its published keys (see resolver below). Without it the
 * address form is refused by name and the bare-key form still works.
 */
export async function verify(request, { origin, now = Date.now() / 1000, resolve } = {}) {
  if (!origin) no("no_origin", "a house must be told its own origin");
  const message = messageOf(request, origin);
  const input = headerOf(message.headers, "signature-input"), signature = headerOf(message.headers, "signature");
  if (input === null && signature === null) return { guests: [] };
  if (input === null || signature === null) no("incomplete", "Signature and Signature-Input travel together");
  const inputs = reader(input).dictionary(), signatures = reader(signature).dictionary();

  const guests = [];
  for (const [label, list] of inputs) {
    if (list.type !== "list") no("bad_header", `${label} is not a list of components`);
    const tag = list.params.get("tag")?.value;
    if (tag !== TAG_KEY && tag !== TAG_ADDRESS) continue;      // someone else's signature, for someone else
    if (guests.length === 2) no("too_many", "at most two signatures");
    const given = signatures.get(label);
    if (given?.type !== "bytes" || given.value.length !== 64) no("incomplete", `no usable signature called ${label}`);
    guests.push(await one(label, list, given.value, message, now, resolve));
  }
  return { guests };
}

async function one(label, list, signature, message, now, resolve) {
  const get = (name, type) => {
    const p = list.params.get(name);
    if (p && p.type !== type) no("bad_header", `${name} has the wrong type`);
    return p?.value;
  };
  const created = get("created", "integer"), expires = get("expires", "integer"), nonce = get("nonce", "string");
  const alg = get("alg", "string"), named = get("keyid", "string"), byAddress = get("tag", "string") === TAG_ADDRESS;
  if (created === undefined || expires === undefined) no("no_window", "created and expires are both needed");
  if (alg !== undefined && alg !== "ed25519") no("unsupported_key", "Symbolon 0.1 uses ed25519 only");
  if (expires <= created) no("bad_window", "expires must come after created");
  if (created > now + SKEW) no("from_the_future", "created is ahead of this house's clock");
  if (expires <= now) no("expired", "this signature has run out; sign again");

  const { bytes, covered } = signatureBase(list, message);
  if (covered.has('"content-digest"') && headerOf(message.headers, "content-digest") !== await digestOf(message.body))
    no("wrong_body", "content-digest is not one sha-256 of the body that arrived");
  const wholeUrl = covered.has('"@target-uri"') || (covered.has('"@authority"') && covered.has('"@path"') && covered.has('"@query"'));
  if (!wholeUrl && !covered.has('"@authority"')) no("no_audience", "the signature does not say which house it is for");
  const binds = covered.has('"@method"') && wholeUrl && (!message.body.length || covered.has('"content-digest"')) ? "request" : "host";

  let jwk, id;
  if (byAddress) {
    const url = agentUrl(label, message, covered);
    if (expires - created > HOST_WINDOW) no("bad_window", "a signature may live a day at most");
    if (!named) no("no_keyid", "the address form names its key");
    if (!resolve) no("address_not_accepted", "this house does not look addresses up; the bare-key form works here");
    const keys = await resolve(url, now);
    for (const candidate of keys) if (await thumbprint(candidate) === named) { jwk = candidate; break; }
    if (!jwk) no("key_not_listed", "that address does not list this key now");
    id = identifierOf(url);
  } else {
    if (!covered.has('"signature-key"')) no("key_not_covered", "the signature must cover signature-key");
    if (binds !== "request") no("too_loose", "the bare-key form covers @method, @target-uri and any body");
    if (expires - created > WINDOW) no("bad_window", `a signature may live ${WINDOW} seconds at most`);
    if (!nonce || nonce.length < 16) no("no_nonce", "the bare-key form needs a nonce of 16 characters or more");
    const member = reader(headerOf(message.headers, "signature-key")).dictionary().get(label);
    if (member?.type !== "token" || member.value !== "hwk") no("unsupported_scheme", "Symbolon 0.1 reads the hwk scheme");
    const field = name => member.params.get(name)?.type === "string" ? member.params.get(name).value : undefined;
    if (field("alg") !== "Ed25519" || member.params.has("kid")) no("unsupported_key", 'an hwk key says alg="Ed25519" and carries no kid');
    jwk = { kty: field("kty"), crv: field("crv"), x: field("x") };
  }
  const print = await thumbprint(jwk);
  if (named !== undefined && named !== print) no("wrong_keyid", "keyid is not the thumbprint of this key");
  const key = await crypto.subtle.importKey("raw", publicBytes(jwk), SPKI_ED25519, false, ["verify"]);
  if (!await crypto.subtle.verify(SPKI_ED25519, key, signature, bytes)) no("not_yours", "the signature does not match this key and this request");
  return { label, form: byAddress ? "address" : "key", id: id ?? keyId(print), thumbprint: print, binds, created, expires, nonce: nonce ?? null };
}

// ── addresses ───────────────────────────────────────────────────────────────

function agentUrl(label, message, covered) {
  const value = headerOf(message.headers, "signature-agent");
  if (value === null) no("no_address", "the address form carries Signature-Agent");
  let url;
  if (value.startsWith('"')) {                                 // the older form that deployed signers still send
    if (!covered.has('"signature-agent"')) no("address_not_covered", "the signature must cover signature-agent");
    url = reader(value).item();
  } else {
    if (!covered.has(`"signature-agent";key=${quote(label)}`)) no("address_not_covered", "the signature must cover its own signature-agent member");
    url = reader(value).dictionary().get(label);
  }
  if (url?.type !== "string" || url.params.size) no("bad_address", "an address is one plain https URL");
  return addressOf(url.value);
}

/** The URL to fetch. A bare origin means its well-known key list. */
export function addressOf(value) {
  let url; try { url = new URL(value); } catch { no("bad_address", "not a URL"); }
  if (url.protocol !== "https:" || url.username || url.password || url.hash) no("bad_address", "an address is https, with no login and no fragment");
  if (url.pathname === "/" && !url.search) url.pathname = DIRECTORY_PATH;
  return url;
}
const identifierOf = url => url.origin + url.pathname;

/**
 * Fetches the keys an address publishes. `allow(url)` decides which addresses this house will
 * look up; the caller must supply it, because a guest chooses the URL and the house makes the request.
 */
export function resolver({ allow, fetch: get = fetch, milliseconds = 3000, maxBytes = 65536, maxKeys = 32, keep = 300 }) {
  if (typeof allow !== "function") throw new TypeError("resolver needs allow(url)");
  const cache = new Map();
  return async function resolve(url, now) {
    const host = url.hostname;
    if (url.port || !host.includes(".") || /^[\d.]+$/.test(host) || host.startsWith("[") || /\.(local|localhost|internal|lan|home|arpa|test)\.?$/i.test(host) || !allow(url))
      no("address_not_accepted", "this house does not look that address up; the bare-key form works here");
    const held = cache.get(url.href);
    if (held && held.until > now) return held.keys;
    let body;
    try {
      const response = await get(url.href, { redirect: "manual", signal: AbortSignal.timeout(milliseconds), headers: { accept: `${DIRECTORY_TYPE}, application/json` } });
      if (response.status !== 200) throw new Error(`status ${response.status}`);
      body = await readUpTo(response, maxBytes);
    } catch (cause) { no("address_unreachable", `could not read that address (${cause.message})`); }
    let listed; try { listed = JSON.parse(body).keys; } catch { listed = null; }
    if (!Array.isArray(listed) || listed.length > maxKeys) no("bad_address", "that address does not answer with a short list of keys");
    const keys = listed.filter(k => {
      if ((k?.nbf ?? 0) > now || (k?.exp ?? Infinity) <= now || (k?.use ?? "sig") !== "sig") return false;
      try { publicBytes(k); return true; } catch { return false; }
    }).map(({ kty, crv, x }) => ({ kty, crv, x }));
    if (cache.size >= 256) cache.delete(cache.keys().next().value);
    cache.set(url.href, { keys, until: now + keep });
    return keys;
  };
}
async function readUpTo(response, limit) {
  const parts = []; let size = 0;
  for await (const part of response.body) {
    size += part.length; if (size > limit) throw new Error(`more than ${limit} bytes`);
    parts.push(part);
  }
  const all = new Uint8Array(size); let at = 0;
  for (const part of parts) { all.set(part, at); at += part.length; }
  return new TextDecoder("utf-8", { fatal: true }).decode(all);
}
