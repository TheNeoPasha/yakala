// Nothing of its own: the test drives it through the service worker's global scope
// (fetch, chrome.declarativeNetRequest).
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', () => self.clients.claim())
