/** "1 task", "2 tasks": a count and its noun. */
export const plural = (n: number, one: string, many: string) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;

/**
 * What went wrong, in the words a thrown `Error` carries (the server's
 * sentence, `ApiError`), or `fallback` when it carries none.
 */
export const messageOf = (err: unknown, fallback: string) => (err instanceof Error && err.message ? err.message : fallback);
