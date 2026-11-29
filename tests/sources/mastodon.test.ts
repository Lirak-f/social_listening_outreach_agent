import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { hashtagsForQuery } from "@/lib/sources/hashtags";
import {
  createMastodonAdapter,
  htmlToText,
  instancesFromEnv,
  normalizeMastodonStatus,
  parseMastodonResult,
  type MastodonStatus,
} from "@/lib/sources/mastodon";
import { SourceError } from "@/lib/sources/types";

const NOW = new Date("2026-11-29T12:00:00Z");
const FIXTURE_DIR = "fixtures/mastodon";

function status(uri: string, overrides: Partial<MastodonStatus> = {}, account: Partial<MastodonStatus["account"]> = {}): MastodonStatus {
  return {
    uri,
    url: `${uri}/web`,
    created_at: "2026-11-28T10:00:00Z",
    content: "<p>We got the keys to our first home today!</p>",
    spoiler_text: "",
    language: "en",
    account: { acct: "sam", url: "https://mastodon.social/@sam", display_name: "Sam", indexable: true, ...account },
    ...overrides,
  };
}

describe("hashtagsForQuery", () => {
  it("uses a taxonomy phrase's hashtags, capped", () => {
    expect(hashtagsForQuery('"got the keys"', 3)).toEqual(["newhome", "firsthome", "homeowner"]);
  });

  it("uses a hashtag or single word as it is, lowercased", () => {
    expect(hashtagsForQuery("#NewHome", 3)).toEqual(["newhome"]);
    expect(hashtagsForQuery("newborn", 3)).toEqual(["newborn"]);
  });

  it("joins the words of any other phrase", () => {
    expect(hashtagsForQuery("first time home buyer", 3)).toEqual(["firsttimehomebuyer"]);
    expect(hashtagsForQuery('  ""  ', 3)).toEqual([]);
  });
});

describe("htmlToText", () => {
  it("turns paragraphs and line breaks into newlines and decodes entities", () => {
    expect(htmlToText("<p>Closing day!</p><p>Keys &amp; coffee<br>&#39;finally&#x27; &quot;home&quot;</p>")).toBe(
      "Closing day!\n\nKeys & coffee\n'finally' \"home\"",
    );
  });
});

describe("normalizeMastodonStatus", () => {
  it("uses the global uri as id and adds the instance to local handles", () => {
    expect(normalizeMastodonStatus(status("https://mastodon.social/users/sam/statuses/1"), "mastodon.social")).toMatchObject({
      platform: "mastodon",
      externalId: "https://mastodon.social/users/sam/statuses/1",
      text: "We got the keys to our first home today!",
      author: { externalId: "https://mastodon.social/@sam", handle: "sam@mastodon.social", displayName: "Sam" },
      lang: "en",
    });
  });

  it("keeps the content warning and the bot flag", () => {
    const post = normalizeMastodonStatus(status("u1", { spoiler_text: "grief" }, { acct: "a@other.server", bot: true }), "x");
    expect(post.text).toBe("CW: grief\nWe got the keys to our first home today!");
    expect(post.author).toMatchObject({ handle: "a@other.server", isBot: true });
  });
});

describe("parseMastodonResult", () => {
  it("skips authors who opted out of indexing, repeats, old posts and broken items (D32)", () => {
    const posts = parseMastodonResult(
      {
        statuses: [
          status("keep"),
          status("keep"),
          status("noindex", {}, { noindex: true }),
          status("not-indexable", {}, { indexable: false }),
          status("old", { created_at: "2026-09-01T00:00:00Z" }),
          { nope: true },
        ],
      },
      "mastodon.social",
      Date.parse("2026-10-30T12:00:00Z"),
    );
    expect(posts.map((p) => p.externalId)).toEqual(["keep"]);
  });

  it.each(readdirSync(FIXTURE_DIR))("parses every post in the recorded fixture %s", (file) => {
    const fixture = JSON.parse(readFileSync(`${FIXTURE_DIR}/${file}`, "utf8"));
    const posts = parseMastodonResult(fixture.response, "mastodon.example");
    expect(posts).toHaveLength(fixture.response.statuses.length);
    for (const post of posts) expect(post.author.handle).toMatch(/^user-[0-9a-f]{8}@mastodon\.example$/);
  });
});

describe("instancesFromEnv", () => {
  it("reads a comma-separated list, or falls back to the defaults", () => {
    expect(instancesFromEnv(" a.social , b.online ")).toEqual(["a.social", "b.online"]);
    expect(instancesFromEnv("")).toEqual(["mastodon.social", "mastodon.online"]);
  });
});

// A fake Mastodon: answers per instance and tag, and records which were called.
function fakeMastodon(answer: (instance: string, tag: string) => Response) {
  const calls: string[] = [];
  const fetchFn = (async (input: string | URL | Request) => {
    const url = new URL(String(input));
    const tag = url.pathname.split("/").pop()!;
    calls.push(`${url.host}#${tag}`);
    return answer(url.host, tag);
  }) as typeof fetch;
  return { fetchFn, calls };
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

describe("createMastodonAdapter", () => {
  const adapter = (fetchFn: typeof fetch) => createMastodonAdapter({ fetchFn, instances: ["a.social", "b.online"], now: () => NOW });

  it("reads each hashtag on each instance and merges posts seen on both", async () => {
    const { fetchFn, calls } = fakeMastodon((host, tag) =>
      json([status("shared"), status(`${host}-${tag}`, { created_at: host === "a.social" ? "2026-11-28T11:00:00Z" : "2026-11-28T09:00:00Z" })]),
    );

    const posts = await adapter(fetchFn).search("#newhome", { limit: 50 });

    expect(calls).toEqual(["a.social#newhome", "b.online#newhome"]);
    expect(posts.map((p) => p.externalId)).toEqual(["a.social-newhome", "shared", "b.online-newhome"]); // newest first
  });

  it("keeps results from the instances that worked", async () => {
    const { fetchFn } = fakeMastodon((host) => (host === "a.social" ? json({}, 503) : json([status("ok")])));
    expect((await adapter(fetchFn).search("newborn", { limit: 10 })).map((p) => p.externalId)).toEqual(["ok"]);
  });

  it("throws when every instance fails, marking rate limits", async () => {
    const { fetchFn } = fakeMastodon(() => json({ error: "Too many requests" }, 429));
    const error = await adapter(fetchFn).search("newborn", { limit: 10 }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SourceError);
    expect((error as SourceError).rateLimited).toBe(true);
  });

  it("drops posts older than 30 days and respects the limit", async () => {
    const { fetchFn } = fakeMastodon(() =>
      json([status("a"), status("b", { created_at: "2026-11-27T10:00:00Z" }), status("old", { created_at: "2026-09-01T00:00:00Z" })]),
    );
    expect((await adapter(fetchFn).search("newborn", { limit: 1 })).map((p) => p.externalId)).toEqual(["a"]);
  });
});
