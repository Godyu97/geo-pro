import { z } from "zod";

export const searchPolicySchema = z.enum(["off", "auto", "forced"]);
export type SearchPolicy = z.infer<typeof searchPolicySchema>;

// A maintenance verification applies to exactly one immutable channel version.
// Responses compatibility alone implies neither tool choice nor source support.
export const nativeSearchSourceSchema = z.string().trim().regex(/^[a-z0-9][a-z0-9_-]{0,39}$/);

export const nativeSearchSchema = z.strictObject({
  tool: z.enum(["web_search", "deepseek_web_search"]),
  version: z.string().trim().min(1).max(80),
  forced: z.boolean(),
  includeSources: z.boolean(),
  sources: z.array(nativeSearchSourceSchema).min(1).max(10)
    .refine((items) => new Set(items).size === items.length)
    .optional(),
}).refine((profile) => profile.tool !== "deepseek_web_search"
  || (!profile.forced && !profile.includeSources && !profile.sources?.length));
export type NativeSearch = z.infer<typeof nativeSearchSchema>;

export function supportsSearch(model: string, profile: NativeSearch | null | undefined, policy: SearchPolicy) {
  if (policy === "off") return true;
  if (!profile || !nativeSearchSchema.safeParse(profile).success || model === "unknown") return false;
  if (model === "deepseek-flash" && profile.tool !== "deepseek_web_search") return false;
  return policy === "auto" || (policy === "forced" && profile.forced);
}

export function matchesNetwork(mode: string, policy: SearchPolicy | null | undefined) {
  return mode === "on" ? policy === "auto" || policy === "forced" : !policy || policy === "off";
}

export function searchBlocker(
  channels: readonly { modelVersion: string; nativeSearch?: NativeSearch | null; searchRequired: number }[],
  policy: SearchPolicy,
) {
  for (const channel of channels) {
    if (channel.searchRequired && policy === "off") return "NETWORK_REQUIRED";
    if (!supportsSearch(channel.modelVersion, channel.nativeSearch, policy)) {
      return channel.nativeSearch && policy === "forced" ? "FORCE_UNSUPPORTED" : "SEARCH_UNVERIFIED";
    }
  }
  return null;
}

// Unspecified legacy protocols cannot attest to a particular online policy.
export function matchesProtocol(protocol: SearchPolicy | null, run: SearchPolicy | null | undefined) {
  return protocol ? protocol === run : !run || run === "off";
}
