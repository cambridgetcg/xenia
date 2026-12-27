#!/usr/bin/env node
// SPDX-License-Identifier: MPL-2.0
// The guest's half, from a terminal:
//   node symbolon/0.1/guest.mjs look   https://house.example/symbolon
//   node symbolon/0.1/guest.mjs meet | return | replace | leave   https://…/symbolon
// Each house gets its own key, kept in ~/.symbolon (or $SYMBOLON_KEYS) as a file only you can read.
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { newKey, sign } from "./symbolon.mjs";

const keysDir = () => process.env.SYMBOLON_KEYS || join(homedir(), ".symbolon");
const fileFor = url => join(keysDir(), `${new URL(url).host.replace(/[^a-z0-9.-]/gi, "_")}.json`);
function save(file, key) {
  mkdirSync(keysDir(), { recursive: true, mode: 0o700 });
  const part = `${file}.part`; rmSync(part, { force: true });
  writeFileSync(part, JSON.stringify(key) + "\n", { mode: 0o600, flag: "wx" }); chmodSync(part, 0o600); renameSync(part, file);
}
const load = file => existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null;

async function send(url, { key, also, act } = {}) {
  const body = act ? JSON.stringify({ act }) : undefined, method = act ? "POST" : "GET";
  const signed = key ? await sign({ method, url, body }, { key, also }) : {};
  // A redirect could carry a signed act to another house, so none is followed.
  const response = await fetch(url, { method, body, redirect: "error", headers: { accept: "application/json", ...(body ? { "content-type": "application/json" } : {}), ...signed } });
  return { status: response.status, answer: await response.json() };
}

export async function run(what, address) {
  const url = new URL(address).href, file = fileFor(url), had = load(file);
  if (what === "look") return send(url);
  // A replacement whose answer was lost: the house may already know the new key and not the old one.
  const waiting = `${file}.next`, next = load(waiting);
  if (had && next && what !== "look") {
    const now = await send(url, { key: next });
    if (now.answer.met) { renameSync(waiting, file); return what === "return" ? now : run(what, address); }
  }
  if (what === "return") return had ? send(url, { key: had }) : { status: null, answer: { kind: "no_key", detail: `no key for this house in ${keysDir()}` } };
  if (what === "meet") {
    const key = had ?? (await newKey()).privateJwk;
    if (!had) save(file, key);                         // saved first: a lost answer must not cost you the key
    return send(url, { key, act: "meet" });
  }
  if (!had) return { status: null, answer: { kind: "no_key", detail: `no key for this house in ${keysDir()}` } };
  if (what === "replace") {
    const also = next ?? (await newKey()).privateJwk;
    if (!next) save(waiting, also);
    const result = await send(url, { key: had, also, act: "replace" });
    if (result.answer.effect === "applied") renameSync(waiting, file);
    else result.answer.your_keys = `both kept; the new one is in ${waiting}`;
    return result;
  }
  if (what === "leave") {
    const result = await send(url, { key: had, act: "leave" });
    if (result.status === 200) { rmSync(file); rmSync(waiting, { force: true }); }
    return result;
  }
  throw new Error("say look, meet, return, replace or leave");
}
if (process.argv[1] && fileURLToPath(import.meta.url) === realpathSync(process.argv[1])) {
  const [what, address] = process.argv.slice(2);
  if (!what || !address) { console.error("guest.mjs look|meet|return|replace|leave <address>"); process.exit(2); }
  try { const { status, answer } = await run(what, address); console.log(JSON.stringify(answer, null, 2)); process.exitCode = status && status < 400 ? 0 : 1; }
  catch (error) { console.error(`${error.message}${error.cause ? ` (${error.cause.message})` : ""}`); process.exitCode = 1; }
}
