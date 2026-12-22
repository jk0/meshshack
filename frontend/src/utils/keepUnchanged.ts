/**
 * `next`, with every top-level value that did not change taken from `prev`, and
 * `prev` itself when nothing did. A refresh of the settings then leaves alone
 * the forms whose own setting is the same, along with what is typed in them.
 */
export function keepUnchanged<T extends object>(prev: T | null, next: T): T {
  if (!prev) return next;
  let changed = Object.keys(prev).length !== Object.keys(next).length;
  const merged = { ...next };
  for (const key of Object.keys(next) as (keyof T)[]) {
    if (JSON.stringify(prev[key]) === JSON.stringify(next[key])) merged[key] = prev[key];
    else changed = true;
  }
  return changed ? merged : prev;
}
