import { searchPolicySchema } from "../../lib/ai/native-search.ts";
import { z } from "zod";
import { brandIdSchema } from "../brands/contracts.ts";
import { monitoringTracks, runStatuses, samplingProtocolRefSchema } from "./contracts.ts";

export const samplingProtocolListLimit = 50;
export const samplingProtocolFamilyLimit = 50;
export const samplingProtocolPinListLimit = 50;
export const samplingProtocolRunListLimit = 50;

export const samplingRegionSchema = z.string().regex(/^[A-Z]{2}$/);

export const samplingTimezoneSchema = z.string().trim().refine((value) => {
  if (value.length < 1 || value.length > 64 || !value.isWellFormed()) return false;
  if (!/^(?:UTC|[A-Za-z]+(?:\/[A-Za-z0-9_+-]+)+)$/.test(value)) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return true;
  } catch {
    return false;
  }
});

const protocolFields = {
  newSessionRequired: z.boolean(),
  searchRequired: z.boolean(),
  searchPolicy: searchPolicySchema.optional(),
  targetRegion: samplingRegionSchema,
  timezone: samplingTimezoneSchema,
};

export const createSamplingProtocolSchema = z.strictObject({
  operationId: brandIdSchema,
  brandId: brandIdSchema,
  ...protocolFields,
}).refine((value) => !value.searchRequired || value.searchPolicy !== "off");

export const freezeSamplingProtocolSchema = z.strictObject({
  operationId: brandIdSchema,
  ...protocolFields,
}).refine((value) => !value.searchRequired || value.searchPolicy !== "off");

export const pinSamplingProtocolSchema = samplingProtocolRefSchema;

export const samplingProtocolErrors = {
  SESSION_REQUIRED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  INVALID_INPUT: 400,
  NOT_FROZEN: 409,
  OPERATION_CONFLICT: 409,
  PIN_CONFLICT: 409,
  SERVICE_UNAVAILABLE: 503,
} as const;

export type SamplingProtocolError = keyof typeof samplingProtocolErrors;
export type CreateSamplingProtocolInput = z.infer<typeof createSamplingProtocolSchema>;
export type FreezeSamplingProtocolInput = z.infer<typeof freezeSamplingProtocolSchema>;
export type PinSamplingProtocolInput = z.infer<typeof pinSamplingProtocolSchema>;
export type SamplingProtocolStatus = "draft" | "frozen";

export type SamplingProtocolView = {
  id: string;
  protocolId: string;
  brandId: string;
  version: number;
  status: SamplingProtocolStatus;
  newSessionRequired: boolean;
  searchRequired: boolean;
  searchPolicy: z.infer<typeof searchPolicySchema> | null;
  targetRegion: string;
  timezone: string;
  createdAt: string;
};

export type SamplingProtocolPinView = {
  runId: string;
  protocolId: string;
  version: number;
  searchRequired: boolean;
};

export type SamplingProtocolList = {
  brands: { id: string; canWrite: boolean; canPin: boolean }[];
  protocols: SamplingProtocolView[];
  pins: (SamplingProtocolPinView & { track: (typeof monitoringTracks)[number] })[];
};

export type SamplingProtocolRunOption = {
  id: string;
  brandId: string;
  track: (typeof monitoringTracks)[number];
  status: (typeof runStatuses)[number];
  createdAt: string;
};
