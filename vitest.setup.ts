import "fake-indexeddb/auto";

if (!globalThis.structuredClone) {
  globalThis.structuredClone = <T>(value: T): T =>
    JSON.parse(JSON.stringify(value));
}

const realFetch = globalThis.fetch;
/** The throwaway server of packages/remote-supabase/scripts, if it runs. */
const localServer = process.env.TEST_SUPABASE_URL;

/**
 * No test may reach the network, except for the throwaway server on this machine. One
 * that needs another answer brings a fake `fetch`.
 */
globalThis.fetch = (request, options) => {
  const address = request instanceof Request ? request.url : String(request);
  return localServer && new URL(address, localServer).origin === new URL(localServer).origin
    ? realFetch(request, options)
    : Promise.reject(new TypeError(`Blocked in tests: ${address}`));
};
