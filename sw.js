// Orthosie AI service worker: lets Chrome install the site as an app.
// It does not save any files, so updates always show up right away.
self.addEventListener("install",()=>self.skipWaiting());
self.addEventListener("activate",e=>e.waitUntil(self.clients.claim()));
self.addEventListener("fetch",()=>{});
