#!/usr/bin/env node
// SPDX-License-Identifier: MPL-2.0
// A house to try Symbolon against: node symbolon/0.1/house.mjs [port]
// It listens on this computer only and forgets everyone when it stops.
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { keeper, memoryStore } from "./keeping.mjs";

export function house({ port = 0, store = memoryStore() } = {}) {
  let answer;
  const server = createServer(async (req, res) => {
    const parts = []; let size = 0;
    for await (const part of req) { size += part.length; if (size > 4096) { res.writeHead(413).end(); return; } parts.push(part); }
    if (new URL(req.url, "http://localhost").pathname !== "/symbolon") {
      res.writeHead(404, { "content-type": "application/json" }).end(JSON.stringify({ code: "nothing_here", next: { method: "GET", href: "/symbolon" } }));
      return;
    }
    const { status, headers, body } = await answer({ method: req.method, url: req.url, headers: req.headers, body: Buffer.concat(parts) });
    res.writeHead(status, headers).end(req.method === "HEAD" ? undefined : JSON.stringify(body, null, 2) + "\n");
  });
  return new Promise(done => server.listen(port, "127.0.0.1", () => {
    const origin = `http://127.0.0.1:${server.address().port}`;
    answer = keeper({ origin, store });
    done({ origin, store, close: () => new Promise(end => server.close(end)) });
  }));
}
if (process.argv[1] && fileURLToPath(import.meta.url) === (await import("node:fs")).realpathSync(process.argv[1])) {
  const { origin } = await house({ port: Number(process.argv[2] ?? 4470) });
  console.log(`A house is open at ${origin}/symbolon (this computer only). Ctrl-C closes it.`);
}
