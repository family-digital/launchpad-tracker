/**
 * The one way the pages call the server: JSON on the Tracker's own origin, its
 * session cookie riding along (`credentials: 'same-origin'`), so a write's
 * `Origin` is the Tracker's and the server lets it through. A refusal is an
 * `ApiError` carrying the server's sentence (`{ error }`) and its whole body (a
 * 409's item as it is now).
 */
export class ApiError extends Error {
  readonly status: number;
  readonly body: unknown;

  constructor(status: number, message: string, body?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.body = body;
  }
}

/** What each refusal says when the server's answer carries no sentence of its own. */
const SAID: Readonly<Record<number, string>> = {
  401: 'You’re signed out. Open the Tracker again from where you signed in.',
  403: 'You can’t do that here.',
  404: 'That isn’t here any more.',
  413: 'That’s too big to send.',
  429: 'Too many tries at once. Wait a moment and try again.',
};

const parse = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

export async function api<T>(path: string, { method = 'GET', body }: { method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'; body?: unknown } = {}): Promise<T> {
  const res = await fetch(path, {
    method,
    credentials: 'same-origin',
    headers: body === undefined ? { Accept: 'application/json' } : { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  const parsed = text ? parse(text) : null;
  if (!res.ok) {
    const own = parsed && typeof parsed === 'object' && 'error' in parsed && typeof (parsed as { error: unknown }).error === 'string' ? (parsed as { error: string }).error : null;
    throw new ApiError(res.status, own ?? SAID[res.status] ?? 'Something went wrong on the server. Try again in a moment.', parsed);
  }
  return parsed as T;
}
