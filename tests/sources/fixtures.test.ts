import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createBlueskyAdapter } from "@/lib/sources/bluesky";
import { findFixture, matchKey } from "@/lib/sources/fixtures";

describe("matchKey", () => {
  it("ignores case, quotes and extra spaces", () => {
    expect(matchKey('"Got  the keys"')).toBe("got the keys");
    expect(matchKey("got the keys")).toBe(matchKey('"got the keys"'));
  });
});

describe("findFixture", () => {
  it("finds the recorded Bluesky search for a keyword, with or without quotes", () => {
    expect(findFixture("bluesky", "got the keys")?.query).toBe('"got the keys"');
    expect(findFixture("bluesky", '"We\'re expecting"')?.query).toBe('"we\'re expecting"');
  });

  it("returns undefined for a keyword or platform with no recording", () => {
    expect(findFixture("bluesky", "new baby")).toBeUndefined();
    expect(findFixture("mastodon", "got the keys")).toBeUndefined();
  });

  it("skips files that are not fixtures", () => {
    const root = mkdtempSync(path.join(tmpdir(), "fixtures-"));
    mkdirSync(path.join(root, "fixtures", "bluesky"), { recursive: true });
    writeFileSync(path.join(root, "fixtures", "bluesky", "notes.json"), JSON.stringify({ hello: "world" }));
    expect(findFixture("bluesky", "hello", root)).toBeUndefined();
  });

  it("gives posts the Bluesky adapter can read back", () => {
    const fixture = findFixture("bluesky", "got the keys")!;
    const posts = createBlueskyAdapter({ handle: "", appPassword: "" }).parseRecorded(fixture.response);
    expect(posts.length).toBeGreaterThan(0);
    expect(posts.every((p) => p.author.handle.endsWith(".bsky.example"))).toBe(true); // pseudonymized
  });
});
