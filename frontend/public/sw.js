/* Service worker: Web Push notifications, installability, and reading offline.
 *
 * Offline reading keeps copies on the device of the app itself and of the last
 * answer to a few read-only requests (the lists, settings, and the newest
 * messages of recent conversations). The network always comes first; a copy is
 * used only when the server cannot be reached, and is marked so the app can say
 * so. Nothing that changes data is ever stored or replayed.
 *
 * Pictures in the chat never change, so a copy of one is used without asking.
 * Safari drops large pictures from its own cache whatever their headers say.
 */

const SHELL_CACHE = "meshshack-shell-v1";
const DATA_CACHE = "meshshack-data-v1";
const PICTURE_CACHE = "meshshack-pictures-v1";
const CACHES = new Set([SHELL_CACHE, DATA_CACHE, PICTURE_CACHE]);
const OFFLINE_HEADER = "X-MeshShack-Offline";
const MAX_SHELL = 200;
const MAX_DATA = 80;
const MAX_PICTURES = 60;
const MAX_PICTURE_BYTES = 5 * 1024 * 1024;
const TIMEOUT_MS = 12000;

const DATA_PATHS = new Set([
  "channels",
  "contacts",
  "health",
  "messages",
  "messages/saved",
  "messages/saved/ids",
  "preferences",
  "radio/config",
  "read-state/unreads",
  "settings",
]);
/** Only the newest page of a conversation, not searches or older pages. */
const MESSAGE_PARAMS = new Set(["limit", "type", "conversation_key"]);

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) {
        // "remoteterm-": the name before 4.0.0.
        if (/^(meshshack|remoteterm)-/.test(name) && !CACHES.has(name)) {
          await caches.delete(name);
        }
      }
      await self.clients.claim();
    })()
  );
});

/** Path under the app's own folder, which may not be the site root. */
function appPath(url) {
  const base = self.registration.scope;
  return url.href.startsWith(base) ? url.href.slice(base.length).split(/[?#]/)[0] : null;
}

function isKeptData(path, url) {
  if (!path.startsWith("api/") || !DATA_PATHS.has(path.slice(4))) return false;
  if (path !== "api/messages") return true;
  return (
    url.searchParams.has("conversation_key") &&
    [...url.searchParams.keys()].every((key) => MESSAGE_PARAMS.has(key))
  );
}

async function keep(cacheName, key, response, max) {
  const cache = await caches.open(cacheName);
  // Deleted first so the newest is last, and the oldest is dropped.
  await cache.delete(key);
  await cache.put(key, response);
  const keys = await cache.keys();
  for (const old of keys.slice(0, Math.max(0, keys.length - max))) await cache.delete(old);
}

/** A proxy or tunnel saying the server is down; the API's own errors are JSON. */
function isServerDown(response) {
  const type = response.headers.get("content-type") || "";
  return response.status >= 502 && !type.includes("json");
}

function withTimeout(promise) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timeout")), TIMEOUT_MS);
    promise.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

function markOffline(response) {
  const headers = new Headers(response.headers);
  headers.set(OFFLINE_HEADER, "1");
  return new Response(response.body, { status: response.status, headers });
}

/** The network's answer, or the last good one when the server cannot be reached. */
async function networkFirst(event, cacheName, key, isGood, max) {
  const network = fetch(event.request);
  // Also stores an answer that comes after the timeout.
  event.waitUntil(
    network
      .then((response) => {
        if (response.ok && !response.redirected && isGood(response)) {
          return keep(cacheName, key, response.clone(), max);
        }
      })
      .catch(() => {})
  );
  const saved = async () => (await caches.open(cacheName)).match(key);
  const copy = await saved();
  try {
    // Without a copy to fall back on, wait as long as it takes.
    const response = await (copy ? withTimeout(network) : network);
    if (!copy || !isServerDown(response)) return response;
  } catch (error) {
    if (!copy) throw error;
  }
  return markOffline(copy);
}

/** For what never changes: build files have their content in their name. */
async function cacheFirst(event, cacheName, isGood, max) {
  const cache = await caches.open(cacheName);
  const copy = await cache.match(event.request.url);
  if (copy) return copy;
  const response = await fetch(event.request);
  if (response.ok && !response.redirected && isGood(response)) {
    event.waitUntil(keep(cacheName, event.request.url, response.clone(), max));
  }
  return response;
}

const isType = (type) => (response) =>
  (response.headers.get("content-type") || "").includes(type);

const isKeptPicture = (response) =>
  isType("image/")(response) &&
  Number(response.headers.get("content-length") || 0) <= MAX_PICTURE_BYTES;

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  const path = appPath(url);
  if (path === null) return;

  if (request.mode === "navigate") {
    // Every page of the app is the same document; API pages are not.
    if (path !== "" && path !== "index.html") return;
    const scope = self.registration.scope;
    event.respondWith(networkFirst(event, SHELL_CACHE, scope, isType("text/html"), MAX_SHELL));
  } else if (path.startsWith("assets/")) {
    event.respondWith(cacheFirst(event, SHELL_CACHE, () => true, MAX_SHELL));
  } else if (/^api\/attachments\/(qu\.ax\/[^/]+|hosted)$/.test(path)) {
    event.respondWith(cacheFirst(event, PICTURE_CACHE, isKeptPicture, MAX_PICTURES));
  } else if (isKeptData(path, url)) {
    event.respondWith(networkFirst(event, DATA_CACHE, request.url, isType("json"), MAX_DATA));
  }
});

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { title: "New message", body: event.data?.text() || "" };
  }

  const title = data.title || "New message";
  const options = {
    body: data.body || "",
    icon: "./favicon-256x256.png",
    badge: "./favicon-96x96.png",
    tag: data.tag || "meshcore-push",
    renotify: Boolean(data.tag),
    data: {
      url_hash: data.url_hash || "",
      message_id: data.message_id || null,
      received_at: data.received_at || null,
    },
    // Browsers without buttons on notifications (Safari) leave it out; there the
    // chat offers the reply once it is open.
    ...(data.message_id && { actions: [{ action: "reply", title: "Reply" }] }),
  };

  event.waitUntil(
    Promise.all([
      self.registration.showNotification(title, options),
      // The number on the app's icon. iOS adds none by itself.
      Number.isInteger(data.badge_count) && self.navigator.setAppBadge
        ? self.navigator.setAppBadge(data.badge_count).catch(() => {})
        : null,
    ])
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const { url_hash: conversation = "", message_id: messageId } = event.notification.data || {};
  // Read by the app (utils/notificationReply.ts): which message this was about.
  const verb = event.action === "reply" ? "reply" : "from";
  const urlHash = conversation && messageId ? `${conversation}/?${verb}=${messageId}` : conversation;
  // Use the SW registration scope as the base URL so subpath deployments
  // (e.g. archworks.co/meshcore/) navigate correctly.
  const base = self.registration.scope;

  event.waitUntil(
    clients
      .matchAll({ type: "window", includeUncontrolled: true })
      .then((windowClients) => {
        // Focus an existing tab if one is open
        for (const client of windowClients) {
          if (client.url.startsWith(base)) {
            client.focus();
            if (urlHash) {
              client.navigate(base + urlHash);
            }
            return;
          }
        }
        // Otherwise open a new tab
        return clients.openWindow(base + (urlHash || ""));
      })
  );
});
