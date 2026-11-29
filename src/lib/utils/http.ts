// Helpers for fetch() calls from the browser.

/**
 * The response body as JSON, or null if it is not JSON. Error pages from the platform
 * (a Vercel timeout, for example) are HTML, and res.json() would throw on them.
 */
export async function readJsonBody<T>(res: Response): Promise<T | null> {
  try {
    return JSON.parse(await res.text()) as T;
  } catch {
    return null;
  }
}
