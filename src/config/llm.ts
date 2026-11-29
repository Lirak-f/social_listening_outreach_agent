// LLM settings (D21). Both providers speak the OpenAI-compatible chat completions API,
// so one small client in src/lib/llm/ serves both. Which one runs is set by env vars:
// LLM_PROVIDER (default "groq") and LLM_FALLBACK_PROVIDER (default "gemini", or "none").

export const LLM_PROVIDERS = ["groq", "gemini"] as const;
export type LlmProviderId = (typeof LLM_PROVIDERS)[number];

export interface LlmProviderConfig {
  label: string; // for logs and error messages
  baseUrl: string; // ".../chat/completions" is appended
  apiKeyEnv: string; // name of the env var that holds the key
  modelEnv: string; // name of the env var that picks the model
  defaultModel?: string; // used when modelEnv is not set
  extraBody?: Record<string, unknown>; // provider-specific request fields
  // Send the zod schema as a strict JSON Schema, so the model can only answer in that shape.
  // Otherwise plain JSON mode is used and zod alone checks the shape (D23, D33).
  jsonSchema?: boolean;
}

const providers: Record<LlmProviderId, LlmProviderConfig> = {
  groq: {
    label: "Groq",
    baseUrl: "https://api.groq.com/openai/v1",
    apiKeyEnv: "GROQ_API_KEY",
    modelEnv: "GROQ_MODEL",
    defaultModel: "openai/gpt-oss-120b",
    // gpt-oss thinks before it answers, and thinking counts against the free tier's
    // 8,000 tokens per minute. Our tasks are simple, so keep it short.
    extraBody: { reasoning_effort: "low" },
    // Groq supports strict mode for gpt-oss-120b, but on 2026-11-29 it cost about 27% more
    // tokens per batch and gave no better answers, so it is off on the free tier (D33).
    // Turn it on with a paid tier, where the per-minute token limit does not bite.
    jsonSchema: false,
  },
  gemini: {
    label: "Gemini",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    apiKeyEnv: "GEMINI_API_KEY",
    modelEnv: "GEMINI_MODEL", // copy a Flash or Flash-Lite model ID from Google AI Studio
  },
};

export const llmConfig = {
  providers,
  defaultProvider: "groq" as LlmProviderId,
  defaultFallback: "gemini" as LlmProviderId | "none",

  // Same input, same output, as far as the model allows.
  temperature: 0,
  // Give up on one LLM call after this long.
  requestTimeoutMs: 30_000,
  // On a rate limit (429), wait for the provider's retry-after and try once more,
  // but only if the wait is at most this long. Otherwise go straight to the fallback.
  // Groq's per-minute token limit resets within a minute, so waiting is better than spending
  // the fallback: Gemini's free tier allows only 20 requests a day for gemini-2.5-flash (D27).
  maxRateLimitWaitSeconds: 60,
  // Wait this long on a 429 that has no retry-after header.
  defaultRateLimitWaitSeconds: 5,
  // If a reply is not valid JSON in the expected shape, ask again this many times.
  invalidOutputRetries: 1,

  // Posts per extraction call. One batch of 8 costs about 2,400 Groq tokens (D27).
  extractBatchSize: 8,
  // Most posts sent to the LLM in one ingest() run. Groq's free tier allows 8,000 tokens a
  // minute (about 3 batches), and a Vercel function stops after 300 seconds, so 6 batches
  // take about 2 minutes at worst. Posts over the cap are reported as "not analyzed" and,
  // once posts are stored, picked up by the next run.
  maxPostsPerRun: 48,
};
