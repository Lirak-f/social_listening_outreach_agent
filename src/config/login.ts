// The login rate limit (D19, D41). Counted per client IP, in Postgres, so it holds across
// serverless instances. A successful login clears that IP's count.

export const loginConfig = {
  // More attempts than this from one IP inside the window are refused without checking
  // the password. The team logs in rarely, so 10 leaves room for typos.
  maxAttempts: 10,
  windowMinutes: 15,
  // Each wrong password also waits this long before answering, so one client guesses slowly.
  failedDelayMs: 1000,
};
