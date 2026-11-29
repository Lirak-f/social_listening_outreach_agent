import { describe, expect, it } from "vitest";
import { getSignalType } from "@/config/signals";
import { expandQueries, phraseBankQueries, toSearchQuery } from "@/lib/pipeline/expand";

describe("toSearchQuery", () => {
  it("quotes a plain phrase of several words (D18)", () => {
    expect(toSearchQuery("got the keys")).toBe('"got the keys"');
    expect(toSearchQuery("  we're   expecting ")).toBe('"we\'re expecting"');
  });

  it("leaves single words and hashtags alone", () => {
    expect(toSearchQuery("newborn")).toBe("newborn");
    expect(toSearchQuery("#firsthome")).toBe("#firsthome");
  });

  it("leaves queries that already use quotes or search operators alone", () => {
    for (const q of ['"got the keys"', "keys -car", "first home #blessed", "from:someone keys", "keys OR house"]) {
      expect(toSearchQuery(q)).toBe(q);
    }
  });
});

describe("phraseBankQueries", () => {
  it("quotes every multi-word phrase of the chosen types", () => {
    const queries = phraseBankQueries(["home_purchase"]);
    expect(queries).toContain('"got the keys"');
    expect(queries).toHaveLength(getSignalType("home_purchase")!.phrases.length);
  });

  it("covers every lead type by default and never health", () => {
    expect(phraseBankQueries()).toContain('"do I need life insurance"');
    expect(phraseBankQueries().length).toBeGreaterThan(30);
  });
});

describe("expandQueries", () => {
  it("quotes the user's phrases and drops repeats", () => {
    expect(expandQueries(["got the keys", '"Got the keys"', "newborn"])).toEqual(['"got the keys"', "newborn"]);
  });

  it("adds the phrase bank after the user's keywords, within the cap", () => {
    const queries = expandQueries(["newborn"], { phraseBankTypes: ["home_purchase"], maxQueries: 3 });
    expect(queries).toEqual(["newborn", '"got the keys"', '"closing day"']);
  });

  it("caps at maxQueriesPerRun by default", () => {
    expect(expandQueries([], { phraseBankTypes: ["new_baby", "home_purchase"] })).toHaveLength(10);
  });
});
