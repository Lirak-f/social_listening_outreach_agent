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
  maxRateLimitWaitSeconds: 20,
  // Wait this long on a 429 that has no retry-after header.
  defaultRateLimitWaitSeconds: 5,
  // If a reply is not valid JSON in the expected shape, ask again this many times.
  invalidOutputRetries: 1,

  // Posts per extraction call. Groq's free tier allows about 8,000 tokens per minute,
  // and each post plus its answer costs a few hundred, so keep batches small.
  extractBatchSize: 8,
  // Most posts sent to the LLM in one ingest() run. The free tier handles about 70 posts a
  // minute, and a Vercel function stops after 300 seconds. Posts over the cap are reported as
  // "not analyzed" and, once posts are stored, picked up by the next run.
  maxPostsPerRun: 80,
};
