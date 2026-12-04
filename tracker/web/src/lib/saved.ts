/**
 * What a person chose in this browser and the pages keep for them (the theme, the road's zoom), each under
 * `tracker-<name>` in the browser's storage. A choice a browser kept under an older name for it (`before`, the
 * older name by choice) is read when the new name holds none, and kept under the new name from then on; the older
 * name is left as it is, so an older release of the pages still finds it. Pure but for the storage handed in; a
 * browser that refuses storage keeps nothing, and nothing fails.
 */
export type ChoiceStorage = Pick<Storage, 'getItem' | 'setItem'>;

/** The name a choice is kept under. */
export const savedKey = (name: string) => `tracker-${name}`;

/** A choice as kept, or null: under its name, else under its older name (then kept under its name too). */
export function readSaved(storage: ChoiceStorage | null, name: string, before: Readonly<Record<string, string>> = {}): string | null {
  if (!storage) return null;
  try {
    const now = storage.getItem(savedKey(name));
    if (now !== null) return now;
    const older = Object.hasOwn(before, name) ? before[name] : undefined;
    const was = older ? storage.getItem(older) : null;
    if (was !== null) storage.setItem(savedKey(name), was);
    return was;
  } catch {
    return null;
  }
}

/** Keeps a choice; a browser that refuses storage keeps it for this visit only. */
export function writeSaved(storage: ChoiceStorage | null, name: string, value: string): void {
  try {
    storage?.setItem(savedKey(name), value);
  } catch {
    // Storage refused (a private window, blocked site data): the choice holds until the page is left.
  }
}
