// Where the relay for shared boards is (worker/relay.js, deployed with wrangler). Served from
// this computer, the page uses the development relay instead (worker/dev-relay.mjs).
//
// A new address must go into index.html's Content Security Policy too (a test checks).

export const RELAY = 'wss://whiteboard-relay.ondra-lengal.workers.dev';
export const DEV_RELAY = 'ws://localhost:8787';

/** The relay for a page at `location`. */
export function relayFor(loc) {
  return ['localhost', '127.0.0.1'].includes(loc.hostname) ? DEV_RELAY : RELAY;
}
