// completeJson(): ask the LLM for JSON and get back data that has passed a zod schema (D21).
//
// Order of attempts:
//   1. The primary provider (LLM_PROVIDER, default Groq).
//      On a rate limit, wait for its retry-after once if the wait is short.
//      On a reply in the wrong shape, ask again once.
//   2. If that still fails, the fallback provider (LLM_FALLBACK_PROVIDER, default Gemini).
// A provider without an API key (or model) is skipped.

import { z } from "zod";
import { LLM_PROVIDERS, llmConfig, type LlmProviderId } from "@/config/llm";
import { errorMessage } from "@/lib/utils/errors";
import { LlmError, chatCompletion, type LlmMessage, type ReplySchema, type ResolvedProvider } from "./chat";

export { LlmError, type LlmMessage } from "./chat";

// What completeJson() needs from the outside world. Tests pass fakes.
export interface LlmDeps {
  fetchFn: typeof fetch;
  env: Record<string, string | undefined>;
  sleep: (ms: number) => Promise<void>;
}

const defaultDeps: LlmDeps = {
  fetchFn: (...args) => fetch(...args),
  env: process.env,
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

export async function completeJson<T>(
  messages: LlmMessage[],
  schema: z.ZodType<T>,
  deps: LlmDeps = defaultDeps,
): Promise<{ data: T; provider: LlmProviderId }> {
  const providers = providerChain(deps.env);
  if (providers.length === 0) {
    throw new Error("No LLM provider is configured. Set GROQ_API_KEY (or GEMINI_API_KEY and GEMINI_MODEL).");
  }

  const replySchema = toReplySchema(schema);
  let lastError: unknown;
  for (const provider of providers) {
    try {
      return { data: await askProvider(provider, messages, schema, replySchema, deps), provider: provider.id };
    } catch (error) {
      // The raw body (error.detail) is not logged: it can echo post text from the prompt.
      console.warn(`llm: ${provider.label} failed: ${errorMessage(error)}`);
      lastError = error;
    }
  }
  throw lastError;
}

/**
 * The zod schema as JSON Schema, for providers with strict structured output.
 * Undefined if zod cannot express it as JSON Schema; then those providers use JSON mode too.
 */
export function toReplySchema(schema: z.ZodType): ReplySchema | undefined {
  try {
    return { name: "reply", schema: z.toJSONSchema(schema, { target: "draft-7" }) as Record<string, unknown> };
  } catch {
    return undefined;
  }
}

async function askProvider<T>(
  provider: ResolvedProvider,
  messages: LlmMessage[],
  schema: z.ZodType<T>,
  replySchema: ReplySchema | undefined,
  deps: LlmDeps,
): Promise<T> {
  for (let attempt = 0; attempt <= llmConfig.invalidOutputRetries; attempt++) {
    const reply = await callWithRateLimitWait(provider, messages, replySchema, deps);
    const parsed = schema.safeParse(parseJsonReply(reply));
    if (parsed.success) return parsed.data;
  }
  throw new LlmError(provider.id, `${provider.label} replied in the wrong format.`);
}

async function callWithRateLimitWait(
  provider: ResolvedProvider,
  messages: LlmMessage[],
  replySchema: ReplySchema | undefined,
  deps: LlmDeps,
) {
  try {
    return await chatCompletion(provider, messages, deps.fetchFn, replySchema);
  } catch (error) {
    if (!(error instanceof LlmError) || !error.rateLimited) throw error;
    const waitSeconds = error.retryAfterSeconds ?? llmConfig.defaultRateLimitWaitSeconds;
    if (waitSeconds > llmConfig.maxRateLimitWaitSeconds) throw error;
    await deps.sleep(waitSeconds * 1000);
    return chatCompletion(provider, messages, deps.fetchFn, replySchema);
  }
}

/** JSON.parse that also accepts a reply wrapped in ```json fences. Returns undefined if invalid. */
export function parseJsonReply(reply: string): unknown {
  const unfenced = reply.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  try {
    return JSON.parse(unfenced);
  } catch {
    return undefined;
  }
}

/** The primary provider, then the fallback, skipping any that are not configured. */
export function providerChain(env: Record<string, string | undefined>): ResolvedProvider[] {
  const primary = parseProviderId(env.LLM_PROVIDER, llmConfig.defaultProvider, "LLM_PROVIDER");
  const fallbackRaw = env.LLM_FALLBACK_PROVIDER || llmConfig.defaultFallback;
  const fallback = fallbackRaw === "none" ? undefined : parseProviderId(fallbackRaw, primary, "LLM_FALLBACK_PROVIDER");

  const ids = [...new Set([primary, fallback].filter((id): id is LlmProviderId => Boolean(id)))];
  return ids.flatMap((id) => {
    const resolved = resolveProvider(id, env);
    return resolved ? [resolved] : [];
  });
}

function parseProviderId(value: string | undefined, fallback: LlmProviderId, envName: string): LlmProviderId {
  if (!value) return fallback;
  if ((LLM_PROVIDERS as readonly string[]).includes(value)) return value as LlmProviderId;
  throw new Error(`${envName} must be one of: ${LLM_PROVIDERS.join(", ")}. Got "${value}".`);
}

function resolveProvider(id: LlmProviderId, env: Record<string, string | undefined>): ResolvedProvider | undefined {
  const config = llmConfig.providers[id];
  const apiKey = env[config.apiKeyEnv];
  const model = env[config.modelEnv] || config.defaultModel;
  if (!apiKey || !model) return undefined;
  return {
    id,
    label: config.label,
    baseUrl: config.baseUrl,
    apiKey,
    model,
    extraBody: config.extraBody,
    jsonSchema: config.jsonSchema,
  };
}
