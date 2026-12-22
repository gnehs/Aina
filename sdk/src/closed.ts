/**
 * Runs before anything else in the page. WebRTC can send what an app reads to anyone, and only Chromium has
 * a policy for it (server/src/adapters/app-policy.ts). Every script an app's page can run is a bundle that
 * starts with this one, in a frame inside it too, so what is taken away here cannot be had again.
 */
for (const name of Object.getOwnPropertyNames(window)) {
  if (/^(webkit|moz)?RTC/.test(name)) Reflect.deleteProperty(window, name)
}
