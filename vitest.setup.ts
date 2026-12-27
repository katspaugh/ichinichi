import "fake-indexeddb/auto";

if (!globalThis.structuredClone) {
  globalThis.structuredClone = <T>(value: T): T =>
    JSON.parse(JSON.stringify(value));
}

/** No test may reach the network. One that needs an answer brings a fake `fetch`. */
globalThis.fetch = (request) =>
  Promise.reject(
    new TypeError(`Blocked in tests: ${request instanceof Request ? request.url : String(request)}`),
  );
