// Where the relay for shared boards is (worker/relay.js, deployed with wrangler). Served from
// this computer, the page uses the development relay instead (worker/dev-relay.mjs).
//
// A new address must go into index.html's Content Security Policy too (a test checks).

export const RELAY = 'wss://whiteboard-relay.ondra-lengal.workers.dev';
export const DEV_RELAY = 'ws://localhost:8787';

/**
 * "Sign in with GitHub" (src/auth.js): the GitHub App's client ID and URL name
 * (github.com/apps/<slug>), and the sign-in relay (worker/auth/auth.js). While clientId is
 * empty, only personal access tokens are offered.
 */
export const GITHUB_APP = {
  clientId: 'Iv23liypSidUjJhedUBf',
  slug: 'whiteboard-app',
  relay: 'https://whiteboard-auth.ondra-lengal.workers.dev',
};

/** The relay for a page at `location`. */
export function relayFor(loc) {
  return ['localhost', '127.0.0.1'].includes(loc.hostname) ? DEV_RELAY : RELAY;
}
