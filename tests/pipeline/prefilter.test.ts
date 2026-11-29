import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { dropReason, prefilter } from "@/lib/pipeline/prefilter";
import { parseSearchResponse } from "@/lib/sources/bluesky";
import type { NormalizedPost } from "@/lib/sources/types";

function post(text: string, overrides: { author?: string; isBot?: boolean } = {}): NormalizedPost {
  const author = overrides.author ?? "did:plc:a";
  return {
    platform: "bluesky",
    externalId: `${author}/${text}`,
    url: "https://bsky.app/profile/a/post/1",
    text,
    postedAt: new Date("2026-11-28T10:00:00Z"),
    author: { externalId: author, handle: "a.bsky.social", isBot: overrides.isBot },
  };
}

describe("dropReason", () => {
  it("keeps short but real personal updates", () => {
    expect(dropReason(post("Got the keys to the new place!!"))).toBeUndefined();
    expect(dropReason(post("lol fair enough. we're expecting"))).toBeUndefined();
  });

  it("keeps Latin-alphabet posts with accented letters (the LLM judges the language)", () => {
    expect(dropReason(post("We finally opened our own café today, déjà vu from the plans"))).toBeUndefined();
  });

  it("drops accounts marked as bots", () => {
    expect(dropReason(post("We just got the keys to our first home!", { isBot: true }))).toBe("bot_account");
  });

  it("counts letters only after removing links, mentions and hashtags", () => {
    expect(dropReason(post("Got the keys?"))).toBe("too_short");
    expect(dropReason(post("www.linkedin.com/pulse/united..."))).toBe("too_short");
    expect(dropReason(post("@someone #newhome #firsthome #closingday wow"))).toBe("too_short");
  });

  it("drops posts in a non-Latin alphabet, whatever language tag they carry", () => {
    expect(dropReason(post("この漢字は何と読みますか？今日は新しい家の鍵をもらいました"))).toBe("other_language");
    expect(dropReason(post("Сегодня мы получили ключи от новой квартиры"))).toBe("other_language");
  });

  it("drops posts stuffed with hashtags", () => {
    const tags = "#a #b #c #d #e #f #g";
    expect(dropReason(post(`Just closed on our first home today ${tags}`))).toBe("too_many_hashtags");
  });

  it("drops ads, music bots and news feeds", () => {
    expect(dropReason(post("“I Got the Keys (feat. JAY-Z & Future)” by DJ Khaled #nowplaying"))).toBe("noise_pattern");
    expect(dropReason(post("Start working toward your own closing day. Glenycia NMLS #2648875"))).toBe("noise_pattern");
    expect(dropReason(post("Trump arrives in Manila for closing day. AI summary from 4 sources."))).toBe("noise_pattern");
    expect(dropReason(post("Closing day at the nursery! All plants 15% off in person"))).toBe("noise_pattern");
  });
});

describe("prefilter", () => {
  it("drops every copy of a text that several authors posted", () => {
    const shared = "Did Mother Nature tell you, 'Boy, you come and go as you please'?";
    const { kept, dropped } = prefilter([
      post(shared, { author: "did:plc:1" }),
      post(shared, { author: "did:plc:2" }),
      post("We got the keys of the house today! I can barely believe it"),
    ]);
    expect(kept.map((p) => p.text)).toEqual(["We got the keys of the house today! I can barely believe it"]);
    expect(dropped.map((d) => d.reason)).toEqual(["shared_by_many", "shared_by_many"]);
  });

  it("keeps the same text twice from one author (it is still one person)", () => {
    const text = "On the closing day of November 2026, I am bound for the City of Peace";
    expect(prefilter([post(text), post(text)]).kept).toHaveLength(2);
  });

  // The recorded fixtures contain real move-ins next to lyrics, ads and bots.
  // The pre-filter must never drop the real ones.
  it("keeps the real life-event posts in the recorded fixtures", () => {
    const all = readdirSync("fixtures/bluesky").flatMap(
      (file) => parseSearchResponse(JSON.parse(readFileSync(`fixtures/bluesky/${file}`, "utf8")).response).posts,
    );
    const { kept, dropped } = prefilter(all);
    const keptTexts = kept.map((p) => p.text);

    for (const start of [
      "Got the keys for the flat and slowly started moving in",
      "We got the keys of the house today!",
      "Got the keys to the new place!!",
      "We just got the keys to this place",
      "The past few weeks have been an emotional rollercoaster. My wife and I got married",
      "SAME.\nWe do have some life insurance",
    ]) {
      expect(keptTexts.some((t) => t.startsWith(start)), start).toBe(true);
    }
    expect(dropped.length).toBeGreaterThan(0);
  });
});
