import { describe, expect, it } from "vitest";
import { keywordBaseline, precisionAtK } from "../../eval/metrics";

describe("keywordBaseline", () => {
  it("finds phrase-bank phrases, ignoring case and curly quotes", () => {
    expect(keywordBaseline("Finally GOT THE KEYS today")).toMatchObject({ isLead: true, types: ["home_purchase"], score: 0.9 });
    expect(keywordBaseline("We’re expecting in May")).toMatchObject({ isLead: true, types: ["new_baby"] });
  });

  it("finds taxonomy hashtags as whole tags", () => {
    expect(keywordBaseline("Moving day #NewHome")).toMatchObject({ isLead: true, types: ["home_purchase"] });
    expect(keywordBaseline("#newhomeowners club").isLead).toBe(false);
  });

  it("scores by the strongest matched event and cannot tell a game from real life", () => {
    // The hard negatives the signal engine should get right and keywords cannot.
    expect(keywordBaseline("Got the keys to my island house in Animal Crossing! Also we're expecting a new villager")).toMatchObject({
      isLead: true,
      score: 1.0,
    });
  });

  it("calls a post without keywords not a lead", () => {
    expect(keywordBaseline("Nursery's painted, 36 days to go")).toEqual({ isLead: false, score: 0, types: [] });
  });
});

describe("precisionAtK", () => {
  const item = (id: string, score: number, isLead: boolean, expectedLead: boolean) => ({ id, score, isLead, expectedLead });

  it("takes the top k predicted leads by score", () => {
    const items = [item("a", 0.9, true, true), item("b", 0.8, true, false), item("c", 0.7, true, true), item("d", 0.95, false, true)];
    expect(precisionAtK(items, 2)).toEqual({ precision: 0.5, shown: 2, hits: 1 });
  });

  it("divides by what is shown when there are fewer than k leads", () => {
    expect(precisionAtK([item("a", 0.9, true, true)], 20)).toEqual({ precision: 1, shown: 1, hits: 1 });
    expect(precisionAtK([], 20)).toEqual({ precision: 0, shown: 0, hits: 0 });
  });

  it("breaks score ties by id, so input order does not matter", () => {
    const items = [item("b", 0.5, true, false), item("a", 0.5, true, true)];
    expect(precisionAtK(items, 1)).toEqual(precisionAtK([...items].reverse(), 1));
    expect(precisionAtK(items, 1).hits).toBe(1);
  });
});
