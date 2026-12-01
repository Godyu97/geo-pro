"use client";

import { useState } from "react";
import { formatNumber } from "@/lib/i18n/format";
import type { Locale } from "@/lib/i18n/locale";
import type { Messages } from "@/lib/i18n/server";
import { createTranslator } from "@/lib/i18n/translate";

export type FrozenPromptSetOption = {
  id: string;
  version: number;
  region: string;
  language: string;
  nonBrandCount: number;
};

type CreateFieldMessages = Pick<
  Messages["formalObservations"],
  "createTitle" | "frozenSetLabel" | "frozenSetOption" | "effectiveOn" | "createBaselineHint" | "frozenCount"
>;

function associated(form?: string) {
  return form ? { form } : {};
}

/**
 * Controlled create-observation fields that keep `frozenNonBrandCount` aligned
 * with the selected brand-scoped frozen question set while keeping form submission native.
 */
export function ObservationCreateFields({
  frozenSets,
  locale,
  messages,
  inputClass,
  form,
}: {
  frozenSets: readonly FrozenPromptSetOption[];
  locale: Locale;
  messages: CreateFieldMessages;
  inputClass: string;
  form?: string;
}) {
  const t = createTranslator(locale, messages);
  const [selectedId, setSelectedId] = useState(frozenSets[0]?.id ?? "");
  const [count, setCount] = useState(frozenSets[0] ? String(frozenSets[0].nonBrandCount) : "");

  return (
    <>
      <h2 className="text-lg font-semibold sm:col-span-2">{t("createTitle")}</h2>
      <label className="min-w-0 space-y-2 text-sm break-words sm:col-span-2">
        <span>{t("frozenSetLabel")}</span>
        <select
          name="frozenSetId"
          required
          value={selectedId}
          onChange={(event) => {
            const nextId = event.target.value;
            setSelectedId(nextId);
            const selected = frozenSets.find((item) => item.id === nextId);
            if (selected) setCount(String(selected.nonBrandCount));
          }}
          className={inputClass}
          {...associated(form)}
        >
          {frozenSets.map((item) => (
            <option key={item.id} value={item.id}>
              {t("frozenSetOption", {
                version: formatNumber(locale, item.version),
                region: item.region,
                language: item.language,
                count: formatNumber(locale, item.nonBrandCount),
              })}
            </option>
          ))}
        </select>
      </label>
      <label className="min-w-0 space-y-2 text-sm break-words sm:col-span-2">
        <span>{t("effectiveOn")}</span>
        <input name="effectiveOn" type="date" required className={inputClass} {...associated(form)} />
        <span className="block text-muted-foreground">{t("createBaselineHint")}</span>
      </label>
      <label className="min-w-0 space-y-2 text-sm break-words">
        <span>{t("frozenCount")}</span>
        <input
          name="frozenNonBrandCount"
          type="number"
          required
          min={1}
          max={500}
          inputMode="numeric"
          value={count}
          onChange={(event) => setCount(event.target.value)}
          className={`${inputClass} tabular-nums`}
          {...associated(form)}
        />
      </label>
    </>
  );
}
