import { createHash } from "node:crypto";
import { parseOfficialReceipt } from "../../lib/ai/official-sampling.ts";
import { citationSetStates, isNativeCitationOrigin, nativeCited, networkTriggers, type TriState } from "./contracts.ts";

export { normalizeUrl } from "./normalize-url.ts";

type CitationSetState = (typeof citationSetStates)[number];
type NetworkTrigger = (typeof networkTriggers)[number];

export type AdoptedCitationInput = {
  rawUrl: string;
  citationOrigin: "provider_native" | "search_candidate";
  positionLabel: string;
  ownership: "unknown";
  pageStatus: "unknown";
};

function adoptedLinks(
  items: ReadonlyArray<{ url: string; position: number }>,
  citationOrigin: AdoptedCitationInput["citationOrigin"],
) {
  const citations: AdoptedCitationInput[] = [];
  for (const item of items) {
    let url: URL;
    try {
      url = new URL(item.url);
    } catch {
      continue;
    }
    if (url.protocol !== "http:" && url.protocol !== "https:") continue;
    citations.push({
      rawUrl: url.toString(),
      citationOrigin,
      positionLabel: String(item.position),
      ownership: "unknown",
      pageStatus: "unknown",
    });
  }
  return citations;
}

/** Resolve only candidates saved with this attempt, never later analyst links. */
export function officialSearchEvidence(receipt: ReturnType<typeof parseOfficialReceipt>) {
  if (!receipt?.searchEvidence) return null;
  const candidates = new Map(receipt.searchResults?.map((item) => [item.position, item.url]));
  return {
    ...receipt.searchEvidence,
    actions: receipt.searchEvidence.actions.map((action) => {
      const sources = action.sources?.flatMap((position) => candidates.get(position) ?? []) ?? null;
      return { ...action, sources: action.sources?.length && !sources?.length ? null : sources };
    }),
  };
}

/** Vendor receipt is the only citation and trigger source for an official attempt. */
export function officialAttemptCapture(receiptText: string | null): {
  citationSetState: CitationSetState;
  networkTrigger: NetworkTrigger;
  citations: AdoptedCitationInput[];
} {
  const receipt = parseOfficialReceipt(receiptText);
  if (!receipt) return { citationSetState: "missing", networkTrigger: "unknown", citations: [] };
  return {
    citationSetState: receipt.citationSetState,
    networkTrigger: receipt.networkTrigger,
    citations: [
      ...adoptedLinks(receipt.citations, "provider_native"),
      ...adoptedLinks(receipt.searchResults ?? [], "search_candidate"),
    ],
  };
}

export const analysisRuleVersion = "s-m0-06-v2";

export function fingerprintAnswer(questionText: string, answerText: string) {
  return createHash("sha256").update(`${questionText}\n${answerText}`, "utf8").digest("hex");
}

function includesAny(text: string, terms: string[]) {
  const lower = text.toLowerCase();
  return terms.some((term) => term && lower.includes(term.toLowerCase()));
}

// A cue must take the target as its object or directly evaluate it as the subject.
const negativeBeforeName = /(?:(?:并不|不太|不再|不|不能|无法)(?:推荐|建议(?:选择)?|要选)|避免(?:选择|使用)?|\b(?:avoid|recommend\s+against|recommend\s+not\s+(?:choosing|using)|(?:not|never|cannot|can['’]t|don['’]t|doesn['’]t|didn['’]t|wouldn['’]t|shouldn['’]t)\s+(?:recommend|consider)))(?:\s+(?:choosing|using))?[:：]?\s*$/iu;
const positiveBeforeName = /(?:推荐|(?:可以|可|值得)考虑|建议选择|首选|\b(?:recommend|consider))(?:\s+(?:choosing|using))?[:：]?\s*$/iu;
const negativeAfterName = /^\s*(?:(?:并不|不太|不)(?:合适|适合|值得推荐)|不是好选择|(?:并不|不太|不)(?:推荐|建议选择)$|(?:is\s+unsuitable|(?:is\s+not|isn['’]t|would\s+not\s+be|wouldn['’]t\s+be)\s+(?:recommended|suitable|(?:a\s+)?good))\b)/iu;
const positiveAfterName = /^\s*(?:适合|值得推荐|(?:可以|可|值得)考虑|推荐$|(?:is|would\s+be)\s+(?:recommended|suitable|a\s+good\s+(?:choice|option|fit))\b)/iu;
const uncertainClause = /是否|未必|不一定|能否|要不要|曾经|(?:并非|不是)(?:在)?推荐|\b(?:whether|might|used\s+to|not\s+necessarily|(?:not|don['’]t|doesn['’]t)\s+(?:think|believe))\b/iu;
const contrastBoundary = /\s*\b(?:but|yet)\b\s+|但是|但|却/iu;
const nameWordCharacter = /[\p{Script=Latin}\p{N}_]/u;

function localRecommendation(answerText: string, names: string[]) {
  const alternatives = names.map((name) => name.trim()).filter(Boolean)
    .sort((a, b) => b.length - a.length)
    .map((name) => {
      const before = nameWordCharacter.test(name.charAt(0)) ? "(?<![\\p{Script=Latin}\\p{N}_])" : "";
      const after = nameWordCharacter.test(name.slice(-1)) ? "(?![\\p{Script=Latin}\\p{N}_])" : "";
      const escaped = name.replace(/[.*+?^$(){}|[\]\\]/g, "\\$&");
      return before + escaped + after;
    });
  if (!alternatives.length) return { recommended: "unknown" as const, span: null };
  const target = new RegExp(alternatives.join("|"), "giu");
  const clauses = answerText.split(/(?<=[。！？!?；;，,\r\n])|(?<=\.)(?=\s|$)/u);
  let positive: string | undefined;
  let negative: string | undefined;

  for (const part of clauses) {
    const clause = part.trim();
    if (/[?？]$/u.test(clause)) continue;
    const text = clause.replace(/[。！!；;，,.]+$/u, "");
    for (const match of text.matchAll(target)) {
      const before = text.slice(0, match.index).split(contrastBoundary).at(-1) ?? "";
      const [after, ...contrasts] = text.slice(match.index + match[0].length).split(contrastBoundary);
      if (uncertainClause.test(before + " " + after)) continue;
      // Consume negated phrases before looking for the affirmative cue inside them.
      if (negativeBeforeName.test(before)) negative ??= clause;
      else if (positiveBeforeName.test(before)) positive ??= clause;
      const negativePredicate = negativeAfterName.test(after);
      const positivePredicate = positiveAfterName.test(after);
      if (negativePredicate) negative ??= clause;
      else if (positivePredicate) positive ??= clause;
      // A contrasting predicate can share the subject without repeating its name.
      if (negativePredicate || positivePredicate) {
        for (const contrast of contrasts) {
          if (negativeAfterName.test(contrast) || negativeAfterName.test("is " + contrast)) negative ??= clause;
          else if (positiveAfterName.test(contrast) || positiveAfterName.test("is " + contrast)) positive ??= clause;
        }
      }
    }
  }

  let recommended: TriState = "unknown";
  if (positive && !negative) recommended = "true";
  if (negative && !positive) recommended = "false";
  const span = [...new Set([positive, negative].filter(Boolean))].join(" ").slice(0, 240) || null;
  return { recommended, span };
}

function hostOf(url: string) {
  try {
    return new URL(url).hostname.toLowerCase().replace(/\.$/, "");
  } catch {
    return "";
  }
}

export function classifyLabels(input: {
  answerText: string;
  brandName: string;
  aliases?: string[];
  officialWebsite?: string | null;
  citations?: Array<{ rawUrl: string; normalizedUrl?: string; citationOrigin: string; ownership?: string }>;
  mentioned?: TriState;
  recommended?: TriState;
  officialSiteCited?: TriState;
}): { mentioned: TriState; recommended: TriState; officialSiteCited: TriState; status: "classified" | "needs_review"; evidenceSpan: string | null } {
  if (input.mentioned && input.recommended && input.officialSiteCited) {
    const status = input.recommended === "true" && input.mentioned === "false" ? "needs_review" : "classified";
    return {
      mentioned: input.mentioned,
      recommended: input.recommended,
      officialSiteCited: input.officialSiteCited,
      status,
      evidenceSpan: null,
    };
  }

  const names = [input.brandName, ...(input.aliases ?? [])].filter(Boolean);
  const mentioned = input.mentioned ?? (includesAny(input.answerText, names) ? "true" : "false");
  const inferred = input.recommended === undefined ? localRecommendation(input.answerText, names) : null;
  const recommended = input.recommended ?? inferred?.recommended ?? "unknown";

  const officialHost = input.officialWebsite ? hostOf(input.officialWebsite) : "";
  const citations = input.citations ?? [];
  const native = citations.filter((item) => isNativeCitationOrigin(item.citationOrigin));
  let officialSiteCited: TriState = "unknown";
  if (!officialHost) officialSiteCited = "false";
  else if (native.length === 0 && !nativeCited(citations)) officialSiteCited = "false";
  else {
    const hit = native.some((item) => {
      const host = hostOf(item.normalizedUrl ?? item.rawUrl);
      return host === officialHost || host.endsWith(`.${officialHost}`);
    });
    officialSiteCited = hit ? "true" : native.length ? "unknown" : "false";
  }

  const status = recommended === "true" && mentioned === "false" ? "needs_review" : "classified";
  return {
    mentioned,
    recommended,
    officialSiteCited: input.officialSiteCited ?? officialSiteCited,
    status,
    evidenceSpan: inferred?.span ?? (mentioned === "true" ? input.answerText.slice(0, 240) : null),
  };
}

export function citationPoolEligibility(citationSetState: "complete" | "partial" | "unsupported" | "missing") {
  return {
    inC: citationSetState === "complete",
    reason: citationSetState === "complete"
      ? null
      : citationSetState === "missing"
        ? "citation-fields-missing"
        : citationSetState,
  };
}
