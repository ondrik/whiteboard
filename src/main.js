// The page's entry point: start the UI, and the service worker that lets the installed app
// start without a network.

import { start } from './ui.js';

start();

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js').catch((err) => console.warn('service worker:', err));
}
