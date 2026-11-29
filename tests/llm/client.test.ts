import { afterEach, describe, expect, it, vi } from "vitest";
import { llmConfig } from "@/config/llm";
import { z } from "zod";
import { LlmError, completeJson, parseJsonReply, providerChain, toReplySchema, type LlmDeps } from "@/lib/llm/client";
import { ExtractionReply } from "@/lib/pipeline/extract";

const Answer = z.object({ ok: z.boolean() });
const messages = [{ role: "user" as const, content: "Say ok" }];

const env = {
  GROQ_API_KEY: "groq-key",
  GEMINI_API_KEY: "gemini-key",
  GEMINI_MODEL: "gemini-flash",
};

const reply = (content: string) =>
  new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 });
const failure = (status: number, headers: Record<string, string> = {}) =>
  new Response("{}", { status, headers });

// A fake fetch that answers each call from a list, and records which host was called.
function fakeDeps(responses: Response[], envOverrides: Record<string, string | undefined> = {}) {
  const hosts: string[] = [];
  const bodies: Record<string, unknown>[] = [];
  const sleep = vi.fn(async () => {});
  const deps: LlmDeps = {
    env: { ...env, ...envOverrides },
    sleep,
    fetchFn: (async (input: string | URL | Request, init?: RequestInit) => {
      hosts.push(new URL(String(input)).host);
      bodies.push(JSON.parse(String(init?.body)));
      const next = responses.shift();
      if (!next) throw new Error("no more fake responses");
      return next;
    }) as typeof fetch,
  };
  return { deps, hosts, bodies, sleep };
}

describe("completeJson", () => {
  it("returns validated data from the primary provider", async () => {
    const { deps, hosts, bodies } = fakeDeps([reply('{"ok": true}')]);

    const result = await completeJson(messages, Answer, deps);

    expect(result).toEqual({ data: { ok: true }, provider: "groq" });
    expect(hosts).toEqual(["api.groq.com"]);
    expect(bodies[0]).toMatchObject({
      model: "openai/gpt-oss-120b",
      response_format: { type: "json_object" }, // strict mode is off by default (D33)
      reasoning_effort: "low",
    });
  });

  describe("with strict mode turned on for Groq", () => {
    const original = llmConfig.providers.groq.jsonSchema;
    afterEach(() => {
      llmConfig.providers.groq.jsonSchema = original;
    });

    it("sends the zod schema as a strict JSON Schema to Groq, and JSON mode to Gemini", async () => {
      llmConfig.providers.groq.jsonSchema = true;
      const { deps, bodies } = fakeDeps([failure(503), reply('{"ok": true}')]);
      await completeJson(messages, Answer, deps);

      expect(bodies[0].response_format).toMatchObject({ type: "json_schema", json_schema: { name: "reply", strict: true } });
      const schema = (bodies[0].response_format as { json_schema: { schema: { properties: object } } }).json_schema.schema;
      expect(schema.properties).toEqual({ ok: { type: "boolean" } });
      expect(bodies[1].response_format).toEqual({ type: "json_object" });
    });
  });

  it("waits for retry-after once on a 429, then retries the same provider", async () => {
    const { deps, hosts, sleep } = fakeDeps([failure(429, { "retry-after": "3" }), reply('{"ok": true}')]);

    const result = await completeJson(messages, Answer, deps);

    expect(result.provider).toBe("groq");
    expect(sleep).toHaveBeenCalledWith(3000);
    expect(hosts).toEqual(["api.groq.com", "api.groq.com"]);
  });

  it("falls back to Gemini when the wait would be too long", async () => {
    const { deps, hosts, sleep } = fakeDeps([failure(429, { "retry-after": "600" }), reply('{"ok": false}')]);

    const result = await completeJson(messages, Answer, deps);

    expect(result).toEqual({ data: { ok: false }, provider: "gemini" });
    expect(sleep).not.toHaveBeenCalled();
    expect(hosts).toEqual(["api.groq.com", "generativelanguage.googleapis.com"]);
  });

  it("falls back to Gemini on a server error", async () => {
    const { deps, hosts } = fakeDeps([failure(503), reply('{"ok": true}')]);
    expect((await completeJson(messages, Answer, deps)).provider).toBe("gemini");
    expect(hosts).toHaveLength(2);
  });

  it("asks again once when the reply has the wrong shape", async () => {
    const { deps, hosts } = fakeDeps([reply('{"ok": "yes"}'), reply('{"ok": true}')]);
    expect((await completeJson(messages, Answer, deps)).provider).toBe("groq");
    expect(hosts).toEqual(["api.groq.com", "api.groq.com"]);
  });

  it("throws the last error when every provider fails", async () => {
    const { deps } = fakeDeps([failure(500), failure(429, { "retry-after": "600" })]);
    const error = await completeJson(messages, Answer, deps).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(LlmError);
    expect((error as LlmError).provider).toBe("gemini");
  });

  it("skips Groq when it has no key", async () => {
    const { deps, hosts } = fakeDeps([reply('{"ok": true}')], { GROQ_API_KEY: undefined });
    expect((await completeJson(messages, Answer, deps)).provider).toBe("gemini");
    expect(hosts).toEqual(["generativelanguage.googleapis.com"]);
  });

  it("explains what to set when no provider is configured", async () => {
    const { deps } = fakeDeps([], { GROQ_API_KEY: undefined, GEMINI_API_KEY: undefined });
    await expect(completeJson(messages, Answer, deps)).rejects.toThrow(/Set GROQ_API_KEY/);
  });
});

describe("providerChain", () => {
  it("uses Groq then Gemini by default", () => {
    expect(providerChain(env).map((p) => p.id)).toEqual(["groq", "gemini"]);
  });

  it("drops the fallback when it is set to none", () => {
    expect(providerChain({ ...env, LLM_FALLBACK_PROVIDER: "none" }).map((p) => p.id)).toEqual(["groq"]);
  });

  it("skips Gemini when no model is set (it has no default)", () => {
    expect(providerChain({ ...env, GEMINI_MODEL: "" }).map((p) => p.id)).toEqual(["groq"]);
  });

  it("rejects an unknown provider name", () => {
    expect(() => providerChain({ ...env, LLM_PROVIDER: "openai" })).toThrow(/LLM_PROVIDER/);
  });
});

describe("parseJsonReply", () => {
  it("accepts plain JSON and JSON in code fences", () => {
    expect(parseJsonReply('{"a":1}')).toEqual({ a: 1 });
    expect(parseJsonReply('```json\n{"a":1}\n```')).toEqual({ a: 1 });
  });

  it("returns undefined for text that is not JSON", () => {
    expect(parseJsonReply("Sure! Here you go")).toBeUndefined();
  });
});

// Groq's strict mode needs every field required and no extra properties, on every object.
// If a schema change breaks that, Groq answers 400 and every batch falls back to Gemini.
describe("toReplySchema", () => {
  type Node = { type?: string; properties?: Record<string, Node>; required?: string[]; additionalProperties?: unknown; items?: Node; anyOf?: Node[] };
  function objects(node: Node): Node[] {
    const children = [...Object.values(node.properties ?? {}), ...(node.items ? [node.items] : []), ...(node.anyOf ?? [])];
    return [...(node.type === "object" ? [node] : []), ...children.flatMap(objects)];
  }

  it("makes the extraction schema strict-mode compatible", () => {
    const schema = toReplySchema(ExtractionReply)!.schema as Node;
    const all = objects(schema);
    expect(all.length).toBeGreaterThanOrEqual(3); // reply, post, signal
    for (const node of all) {
      expect(node.additionalProperties).toBe(false);
      expect([...(node.required ?? [])].sort()).toEqual(Object.keys(node.properties ?? {}).sort());
    }
  });

  it("returns undefined for a schema zod cannot express, so JSON mode is used", () => {
    expect(toReplySchema(z.date())).toBeUndefined();
  });
});
