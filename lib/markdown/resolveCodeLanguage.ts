import {
  bundledLanguages,
  bundledLanguagesInfo,
  type BundledLanguage,
} from "shiki";

const languageIds = new Map<string, string>([
  ...Object.keys(bundledLanguages).map((name) => [name, name] as const),
  ...bundledLanguagesInfo.flatMap(({ id, aliases = [] }) =>
    aliases.map((alias) => [alias, id] as const),
  ),
]);

/** Turns a code fence's language name into Shiki's id, or null if unknown. */
export function resolveCodeLanguage(name: string): BundledLanguage | null {
  const id = languageIds.get(name.trim().toLowerCase());
  return (id as BundledLanguage | undefined) ?? null;
}
