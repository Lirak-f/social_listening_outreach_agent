// One call to an OpenAI-compatible chat completions endpoint (Groq and Gemini both offer one).
// https://console.groq.com/docs/openai, https://ai.google.dev/gemini-api/docs/openai
//
// Plain fetch, no SDK. It returns the reply text. Parsing and checking it is the caller's job.

import { llmConfig, type LlmProviderId } from "@/config/llm";

export interface LlmMessage {
  role: "system" | "user" | "assistant"; // "assistant" replays an earlier reply, to ask for a fix
  content: string;
}

/** A provider that is ready to call: its config plus the key and model from the env. */
export interface ResolvedProvider {
  id: LlmProviderId;
  label: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  extraBody?: Record<string, unknown>;
  jsonSchema?: boolean;
}

/** A JSON Schema for the reply, used by providers that support strict structured output. */
export interface ReplySchema {
  name: string;
  schema: Record<string, unknown>;
}

// `message` is short and safe to show in the UI or logs. `detail` holds the raw response
// body for server logs only (it can echo parts of the prompt, which contain post text).
export class LlmError extends Error {
  constructor(
    public readonly provider: LlmProviderId,
    message: string,
    public readonly status?: number,
    public readonly retryAfterSeconds?: number,
    public readonly detail?: string,
  ) {
    super(message);
    this.name = "LlmError";
  }

  get rateLimited(): boolean {
    return this.status === 429;
  }
}

export async function chatCompletion(
  provider: ResolvedProvider,
  messages: LlmMessage[],
  fetchFn: typeof fetch = fetch,
  replySchema?: ReplySchema,
): Promise<string> {
  // Strict mode: the model can only produce JSON in this shape. JSON mode: any JSON object.
  // Either way zod checks the reply afterwards.
  const responseFormat =
    provider.jsonSchema && replySchema
      ? { type: "json_schema", json_schema: { name: replySchema.name, strict: true, schema: replySchema.schema } }
      : { type: "json_object" };
  const res = await fetchFn(`${provider.baseUrl}/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${provider.apiKey}` },
    body: JSON.stringify({
      model: provider.model,
      messages,
      temperature: llmConfig.temperature,
      response_format: responseFormat,
      ...provider.extraBody,
    }),
    signal: AbortSignal.timeout(llmConfig.requestTimeoutMs),
  });

  if (!res.ok) {
    const detail = (await res.text()).slice(0, 500);
    const retryAfter = Number(res.headers.get("retry-after"));
    const message =
      res.status === 429
        ? `${provider.label} rate limit reached.`
        : `${provider.label} request failed (HTTP ${res.status}).`;
    throw new LlmError(provider.id, message, res.status, retryAfter > 0 ? retryAfter : undefined, detail);
  }

  const json = (await res.json()) as { choices?: { message?: { content?: string | null } }[] };
  const content = json.choices?.[0]?.message?.content;
  if (!content) throw new LlmError(provider.id, `${provider.label} returned an empty reply.`, res.status);
  return content;
}
