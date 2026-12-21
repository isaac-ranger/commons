/**
 * Where a window's request goes in the world: the same path under /v3/window, with its query string kept.
 *
 * One function for both launchers: tools/window.ts (the page for one person) and tools/door.ts (the page for many). Each used to
 * build this address by hand, and they drifted. The door kept the query string. The one-person window sent the path alone, so
 * /api/thing?id=wall reached the world as /api/thing, and every closer look on that page was refused with "say which thing: ?id="
 * (200 from the door, 400 from the window, same Jo, same thing).
 */
export function windowUpstream(engine: string, path: string, requestUrl: string): string {
  return `${engine}/v3/window${path}${new URL(requestUrl).search}`;
}
