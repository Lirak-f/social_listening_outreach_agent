// `npm run eval`: run the signal engine (pre-filter + LLM extraction + scoring) on the labeled
// posts in eval/labeled-posts.json and report how often it is right. Calls the real LLM.
//
// EVAL_RUNS=3 npm run eval   runs the set several times, to see how much answers vary (D24).
// Each run is compared with a keyword-only baseline (eval/metrics.ts), which needs no LLM:
// precision, recall and precision@20 (the review queue shows the top 20).
// The full report is written to eval/results/latest.json (not committed).

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { it } from "vitest";
import { scoringConfig } from "@/config/scoring";
import { completeJson } from "@/lib/llm/client";
import { aggregatePeople } from "@/lib/pipeline/aggregate";
import { extractSignals, type CompleteJson } from "@/lib/pipeline/extract";
import { prefilter } from "@/lib/pipeline/prefilter";
import type { NormalizedPost } from "@/lib/sources/types";
import { keywordBaseline, precisionAtK, type Ranked } from "./metrics";

interface LabeledPost {
  id: string;
  source: string;
  text: string;
  expected: { types: string[]; exclude?: string };
  note?: string;
}

interface Verdict {
  id: string;
  expectedLead: boolean;
  predictedLead: boolean;
  outcome: "dropped_by_prefilter" | "llm_failed" | "analyzed";
  expectedTypes: string[];
  predictedTypes: string[];
  score: number;
}

const NOW = new Date();
const labeled: LabeledPost[] = JSON.parse(readFileSync("eval/labeled-posts.json", "utf8")).posts;

// Each labeled post gets its own author, so a person's score is the score of that one post.
function toPost(item: LabeledPost): NormalizedPost {
  return {
    platform: "bluesky",
    externalId: item.id,
    url: `https://example.invalid/${item.id}`,
    text: item.text,
    postedAt: NOW,
    author: { externalId: item.id, handle: item.id },
  };
}

async function runOnce(): Promise<{ verdicts: Verdict[]; providers: Record<string, number> }> {
  const posts = labeled.map(toPost);
  const { kept, dropped } = prefilter(posts);

  const providers: Record<string, number> = {};
  const complete = (async (messages, schema) => {
    const result = await completeJson(messages, schema);
    providers[result.provider] = (providers[result.provider] ?? 0) + 1;
    return result;
  }) as CompleteJson;
  const extraction = await extractSignals(kept, complete);
  const people = aggregatePeople(extraction.analyzed, NOW);

  const droppedIds = new Set(dropped.map((d) => d.post.externalId));
  const failedIds = new Set(extraction.failed.map((p) => p.externalId));
  const verdicts = labeled.map((item): Verdict => {
    const person = people.find((p) => p.author.externalId === item.id);
    const selfTypes = person?.posts.flatMap((p) => p.signals).filter((s) => s.subject === "self").map((s) => s.type) ?? [];
    return {
      id: item.id,
      expectedLead: item.expected.types.length > 0,
      predictedLead: Boolean(person?.isLead),
      outcome: droppedIds.has(item.id) ? "dropped_by_prefilter" : failedIds.has(item.id) ? "llm_failed" : "analyzed",
      expectedTypes: item.expected.types,
      predictedTypes: [...new Set(selfTypes)],
      score: person?.score ?? 0,
    };
  });
  return { verdicts, providers };
}

function summarize(verdicts: Verdict[]) {
  const count = (test: (v: Verdict) => boolean) => verdicts.filter(test).length;
  const tp = count((v) => v.expectedLead && v.predictedLead);
  const fp = count((v) => !v.expectedLead && v.predictedLead);
  const fn = count((v) => v.expectedLead && !v.predictedLead);
  const ratio = (a: number, b: number) => (b === 0 ? 0 : Math.round((a / b) * 100) / 100);

  // Per type: of the posts that should show this type, how many did?
  const perType: Record<string, { expected: number; found: number }> = {};
  for (const v of verdicts) {
    for (const type of v.expectedTypes) {
      perType[type] ??= { expected: 0, found: 0 };
      perType[type].expected++;
      if (v.predictedTypes.includes(type)) perType[type].found++;
    }
  }
  return {
    precision: ratio(tp, tp + fp), // of the posts we called leads, how many were
    recall: ratio(tp, tp + fn), // of the real leads, how many we found
    truePositives: tp,
    falsePositives: fp,
    falseNegatives: fn,
    llmFailed: count((v) => v.outcome === "llm_failed"),
    perType,
  };
}

const K = scoringConfig.topN;

function asRanked(verdicts: Verdict[]): Ranked[] {
  return verdicts.map((v) => ({ id: v.id, score: v.score, isLead: v.predictedLead, expectedLead: v.expectedLead }));
}

// The baseline does not change between runs, so it is computed once.
const baseline: Verdict[] = labeled.map((item) => {
  const keyword = keywordBaseline(item.text);
  return {
    id: item.id,
    expectedLead: item.expected.types.length > 0,
    predictedLead: keyword.isLead,
    outcome: "analyzed",
    expectedTypes: item.expected.types,
    predictedTypes: keyword.types,
    score: keyword.score,
  };
});

function comparisonLine(name: string, verdicts: Verdict[]): string {
  const s = summarize(verdicts);
  const p = precisionAtK(asRanked(verdicts), K);
  return `  ${name.padEnd(14)} precision ${s.precision.toFixed(2)}  recall ${s.recall.toFixed(2)}  precision@${K} ${p.precision.toFixed(2)} (${p.hits} of ${p.shown} shown)  TP ${s.truePositives} FP ${s.falsePositives} FN ${s.falseNegatives}`;
}

it("signal engine on the labeled set", async () => {
  const runs = Number(process.env.EVAL_RUNS ?? 1);
  const results: Awaited<ReturnType<typeof runOnce>>[] = [];
  for (let run = 0; run < runs; run++) results.push(await runOnce());

  const textById = new Map(labeled.map((p) => [p.id, p.text.replace(/\s+/g, " ").slice(0, 90)]));
  const lines: string[] = [];
  results.forEach(({ verdicts, providers }, run) => {
    const s = summarize(verdicts);
    lines.push(
      `Run ${run + 1}: precision ${s.precision}, recall ${s.recall} (TP ${s.truePositives}, FP ${s.falsePositives}, FN ${s.falseNegatives}, LLM failed ${s.llmFailed}) calls ${JSON.stringify(providers)}`,
      `  per type: ${Object.entries(s.perType).map(([t, c]) => `${t} ${c.found}/${c.expected}`).join(", ")}`,
      comparisonLine("signal engine", verdicts),
      comparisonLine("keywords only", baseline),
    );
    for (const v of verdicts.filter((v) => v.expectedLead !== v.predictedLead)) {
      const kind = v.predictedLead ? "FALSE LEAD" : `MISSED (${v.outcome})`;
      lines.push(`  ${kind} ${v.id} score ${v.score.toFixed(2)} [${v.predictedTypes.join(",")}] ${textById.get(v.id)}`);
    }
  });
  if (runs > 1) {
    const flips = labeled.filter((p) => new Set(results.map((r) => r.verdicts.find((v) => v.id === p.id)!.predictedLead)).size > 1);
    lines.push(`Posts whose verdict changed between runs: ${flips.length} ${flips.map((p) => p.id).join(", ")}`);
  }

  console.log(lines.join("\n"));
  mkdirSync("eval/results", { recursive: true });
  writeFileSync(
    "eval/results/latest.json",
    JSON.stringify(
      {
        at: NOW,
        k: K,
        baseline: { ...summarize(baseline), precisionAtK: precisionAtK(asRanked(baseline), K), verdicts: baseline },
        runs: results.map((r) => ({
          ...summarize(r.verdicts),
          precisionAtK: precisionAtK(asRanked(r.verdicts), K),
          providers: r.providers,
          verdicts: r.verdicts,
        })),
      },
      null,
      2,
    ),
  );
});
