/**
 * The id a custom provider gets from its display name, and the ids it must not take. Kept out of
 * `add-dialog.tsx` so the collision rule can be unit-tested: that file renders with Solid.
 */

/** A provider id from its display name: lowercase words joined with dashes, unique against `taken`. */
export function providerIDFromName(name: string, taken: ReadonlySet<string>) {
  const base =
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "custom"

  if (!taken.has(base)) return base

  let index = 2

  while (taken.has(`${base}-${index}`)) index += 1

  return `${base}-${index}`
}

/**
 * Ids a new custom provider must not take: the whole catalog, not the rows currently on screen.
 * Saving writes `providers.<id>` into the config, and that patch merges over the built-in definition
 * of the same id (packages/core/src/config.ts:695-709), after which the dialog connects with that
 * integration's key - so a name that collides with a real provider silently redirects it.
 */
export function reservedProviderIDs(...ids: Array<Iterable<string>>) {
  return new Set(ids.flatMap((source) => Array.from(source)))
}
