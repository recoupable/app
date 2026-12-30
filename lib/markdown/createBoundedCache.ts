/**
 * Least-recently-used cache limited by the total length of its keys.
 *
 * Storing a key drops every key it starts with, so when keys end in streamed
 * text only the latest version of that text is kept.
 */
export function createBoundedCache<Value>(maxCharacters: number) {
  // Map order doubles as recency: oldest first.
  const entries = new Map<string, Value>();
  let characters = 0;

  const drop = (key: string) => {
    if (entries.delete(key)) characters -= key.length;
  };

  return {
    get(key: string) {
      const value = entries.get(key);
      if (value !== undefined) {
        entries.delete(key);
        entries.set(key, value);
      }
      return value;
    },
    set(key: string, value: Value) {
      for (const stored of entries.keys()) {
        if (key.startsWith(stored)) drop(stored);
      }
      entries.set(key, value);
      characters += key.length;
      for (const stored of entries.keys()) {
        if (characters <= maxCharacters || stored === key) break;
        drop(stored);
      }
    },
  };
}
