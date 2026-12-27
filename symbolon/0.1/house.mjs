#!/usr/bin/env node
// SPDX-License-Identifier: MPL-2.0
// A house to try Symbolon against: node symbolon/0.1/house.mjs [port]
// It listens on this computer only and forgets everyone when it stops.
import { realpathSync } from "node:fs";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { keeper, memoryStore } from "./keeping.mjs";

const PATH = "/symbolon", LIMIT = 4096;

export function house({ port = 0, store = memoryStore() } = {}) {
  let answer;
  const server = createServer(async (req, res) => {
    const send = (status, headers, body) => { if (!res.headersSent) res.writeHead(status, { "content-type": "application/json; charset=utf-8", ...headers }).end(req.method === "HEAD" ? undefined : JSON.stringify(body, null, 2) + "\n"); };
    try {
      if (req.url.split("?")[0] !== PATH) return send(404, {}, { code: "nothing_here", next: { method: "GET", href: PATH } });
      const parts = []; let size = 0;
      for await (const part of req) { size += part.length; if (size > LIMIT) return send(413, { connection: "close" }, { code: "too_much", detail: `at most ${LIMIT} bytes` }); parts.push(part); }
      const { status, headers, body } = await answer({ method: req.method, url: req.url, headers: req.headers, body: Buffer.concat(parts) });
      send(status, headers, body);
    } catch { send(500, { connection: "close" }, { code: "our_fault", detail: "something broke here; what became of an act is unknown", effect: "unknown" }); }
  });
  return new Promise((done, failed) => server.once("error", failed).listen(port, "127.0.0.1", () => {
    const origin = `http://127.0.0.1:${server.address().port}`;
    answer = keeper({ origin, path: PATH, store });
    done({ origin, store, close: () => new Promise(end => { server.close(end); server.closeAllConnections(); }) });
  }));
}
if (process.argv[1] && fileURLToPath(import.meta.url) === realpathSync(process.argv[1])) {
  const { origin } = await house({ port: Number(process.argv[2] ?? 4470) });
  console.log(`A house is open at ${origin}${PATH} (this computer only). Ctrl-C closes it.`);
}
