import { createServer, request } from "node:http";
import type { AddressInfo } from "node:net";
import { BUILT } from "./app";

/**
 * The built app at an address whose server can really be stopped. Playwright's own
 * `setOffline` makes Firefox refuse a reload that the service worker would answer.
 */
export async function serveBuilt() {
  const server = createServer((asked, answer) => {
    const { method, headers, url } = asked;
    const passOn = request(BUILT + url, { method, headers }, (reply) => {
      answer.writeHead(reply.statusCode ?? 502, reply.headers);
      reply.pipe(answer);
    });
    passOn.on("error", () => answer.destroy());
    asked.pipe(passOn);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    address: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    stop: async () => {
      const stopped = new Promise((resolve) => server.close(resolve));
      server.closeAllConnections();
      await stopped;
    },
  };
}
