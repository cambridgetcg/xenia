#!/usr/bin/env node
// SPDX-License-Identifier: MPL-2.0
// The guest's half, from a terminal:
//   node symbolon/0.1/guest.mjs look | meet | return | replace | leave   https://house.example/symbolon
// Each house address gets its own key, kept in ~/.symbolon (or $SYMBOLON_KEYS) as a file only you can read.
import { createHash } from "node:crypto";
import { existsSync, linkSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { keyId, newKey, sign, thumbprint } from "./symbolon.mjs";

const folder = () => process.env.SYMBOLON_KEYS || join(homedir(), ".symbolon");
const fileFor = url => join(folder(), `${url.host.replace(/[^a-z0-9.-]/gi, "_")}-${createHash("sha256").update(url.href).digest("hex").slice(0, 12)}.json`);
const closed = path => { if (statSync(path).mode & 0o077) throw new Error(`others on this computer can open ${path}; close it first (chmod go= ${path})`); };
const load = file => { if (!existsSync(file)) return null; closed(folder()); closed(file); return JSON.parse(readFileSync(file, "utf8")).key; };
/** Runs one command at a time for each house address, so that none deletes a key another has just made. */
async function alone(file, work) {
  const lock = `${file}.lock`; mkdirSync(folder(), { recursive: true, mode: 0o700 });
  for (let tries = 0; ; tries++) {
    try { writeFileSync(lock, String(process.pid), { flag: "wx", mode: 0o600 }); break; }
    catch (error) {
      if (error.code !== "EEXIST") throw error;
      const owner = Number(readIf(lock)); let running = true;
      if (owner && owner !== process.pid) try { process.kill(owner, 0); } catch (e) { running = e.code === "EPERM"; }
      if (!running) { rmSync(lock, { force: true }); continue; }          // left behind by a command that died
      if (tries > 300) throw new Error(`another command is still using this key (${lock})`);
      await new Promise(done => setTimeout(done, 100));
    }
  }
  try { return await work(); } finally { rmSync(lock, { force: true }); }
}
const readIf = file => { try { return readFileSync(file, "utf8"); } catch { return ""; } };

/** Writes a key whole or not at all. If one is already there it stays, and that one is returned. */
function keep(file, house, key) {
  mkdirSync(folder(), { recursive: true, mode: 0o700 });
  closed(folder());
  const part = `${file}.${process.pid}.part`; rmSync(part, { force: true });
  writeFileSync(part, JSON.stringify({ house, key }) + "\n", { mode: 0o600, flag: "wx" });
  try { linkSync(part, file); } catch (error) { if (error.code !== "EEXIST") throw error; } finally { rmSync(part, { force: true }); }
  return load(file);
}

let patience = 15000;                                // milliseconds to wait for a house
export const waitAtMost = milliseconds => { patience = milliseconds; };
async function send(url, { key, also, act } = {}) {
  const body = act ? JSON.stringify({ act }) : undefined, method = act ? "POST" : "GET";
  const signed = key ? await sign({ method, url: url.href, body }, { key, also }) : {};
  // A redirect could carry a signed act to another house, so none is followed.
  const response = await fetch(url, { method, body, redirect: "manual", signal: AbortSignal.timeout(patience), headers: { accept: "application/json", ...(body ? { "content-type": "application/json" } : {}), ...signed } });
  if (response.status >= 300 && response.status < 400) { await response.body?.cancel(); throw new Error("that address points somewhere else; ask for the real one. Your keys are unchanged"); }
  let text = ""; const decoder = new TextDecoder();
  for await (const part of response.body) { text += decoder.decode(part, { stream: true }); if (text.length > 65536) throw new Error("that answer is too long to be a house's"); }
  let answer; try { answer = JSON.parse(text); } catch { answer = null; }
  if (answer?.schema_version !== "xenia.symbolon/0.1") throw new Error(`that address answered ${response.status} but isn't a Symbolon house; your keys are unchanged`);
  return { status: response.status, answer };
}
/** Did this house answer about this very key? Only then may a key file change. */
const about = async (answer, key) => answer.kind === "recognition" && answer.as?.id === keyId(await thumbprint(key));

export async function run(what, address) {
  if (!["look", "meet", "return", "replace", "leave"].includes(what)) throw new Error("say look, meet, return, replace or leave");
  const url = new URL(address); url.hash = "";
  if (what === "look") return send(url);
  return alone(fileFor(url), () => withKey(what, url));
}
async function withKey(what, url) {
  const file = fileFor(url), waiting = `${file}.next`;
  let had = load(file); const next = load(waiting);
  if (!had && what !== "meet") return { status: null, answer: { kind: "no_key", detail: `there is no key for this address in ${folder()}` } };

  // A replacement whose answer was lost: the house may already know the new key and not the old one.
  if (had && next) {
    const { answer } = await send(url, { key: next });
    if (answer.met && await about(answer, next)) { renameSync(waiting, file); had = next; }
  }
  if (what === "return") return send(url, { key: had });
  if (what === "meet") return send(url, { key: had ?? keep(file, url.href, (await newKey()).privateJwk), act: "meet" });   // kept first: a lost answer mustn't cost you the key
  if (what === "replace") {
    const also = load(waiting) ?? keep(waiting, url.href, (await newKey()).privateJwk);
    const result = await send(url, { key: had, also, act: "replace" });
    if (result.answer.effect === "applied" && await about(result.answer, also)) renameSync(waiting, file);
    else result.answer.your_keys = `both are kept; the new one is in ${waiting}`;
    return result;
  }
  const result = await send(url, { key: had, act: "leave" });
  if (result.status === 200 && result.answer.met === false && await about(result.answer, had)) { rmSync(file); rmSync(waiting, { force: true }); }
  else result.answer.your_keys = "kept, because the house didn't say that you have left";
  return result;
}
if (process.argv[1] && fileURLToPath(import.meta.url) === realpathSync(process.argv[1])) {
  const [what, address] = process.argv.slice(2);
  if (!what || !address) { console.error("guest.mjs look|meet|return|replace|leave <address>"); process.exit(2); }
  try {
    const { status, answer } = await run(what, address); console.log(JSON.stringify(answer, null, 2));
    process.exitCode = status && status < 400 && (what === "look" || answer.kind === "recognition") ? 0 : 1;
  }
  catch (error) { console.error(`${error.message}${error.cause ? ` (${error.cause.message})` : ""}`); process.exitCode = 1; }
}
