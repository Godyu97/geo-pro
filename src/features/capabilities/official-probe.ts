import "server-only";

import { requestOfficialSample } from "../../lib/ai/official-sampling-http.ts";
import { priceMinor, type OfficialSamplingConfig } from "../../lib/ai/official-sampling.ts";

const verificationOutputTokens = 64;
const maxProbeMinor = 100;

export function officialProbeQuote(config: OfficialSamplingConfig, model: string) {
  const estimatedMinor = priceMinor(
    { input_tokens: 256, output_tokens: verificationOutputTokens }, model, config.priceTable,
  );
  if (estimatedMinor === null || estimatedMinor > maxProbeMinor) return null;
  return { upperMinor: Math.max(1, estimatedMinor), currency: config.priceTable.currency };
}

export function probeOfficialResponses(
  config: OfficialSamplingConfig, model: string, quote: NonNullable<ReturnType<typeof officialProbeQuote>>, fetchImpl?: typeof fetch,
) {
  return requestOfficialSample({ ...config, timeoutMs: Math.min(15_000, config.timeoutMs ?? 15_000) }, {
    questionText: "Reply with the word OK.",
    requestedNetworkMode: "off", searchPolicy: "off",
    model,
    citationCapability: "unsupported",
    maxOutputTokens: verificationOutputTokens,
    ...quote,
  }, fetchImpl);
}
