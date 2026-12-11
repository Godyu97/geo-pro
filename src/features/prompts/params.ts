import { z } from "zod";
import { cursorSchema, type PromptCursor } from "./contracts.ts";
import { brandIdSchema } from "../brands/contracts.ts";

const cursorParam = z.string().max(80).transform((input) => {
  const separator = input.lastIndexOf(",");
  if (separator <= 0) return null;
  return { at: input.slice(0, separator), id: input.slice(separator + 1) };
}).pipe(cursorSchema);

export const workspaceParams = z.strictObject({
  version: brandIdSchema.optional(),
  after: cursorParam.optional(),
});

export const comparisonParams = z.strictObject({
  baselineVersion: brandIdSchema,
  comparisonVersion: brandIdSchema,
}).refine(({ baselineVersion, comparisonVersion }) => baselineVersion !== comparisonVersion);

export const cursorValue = ({ id, at }: PromptCursor) => `${at},${id}`;
