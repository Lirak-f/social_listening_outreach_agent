// `catch (error)` gives `unknown`. This turns it into a message we can log or store.

export function errorMessage(error: unknown, fallback?: string): string {
  if (error instanceof Error) return error.message;
  return fallback ?? String(error);
}
