"use client";

import Link from "next/link";
import { createContext, useContext, useState, type ReactNode } from "react";
import type { SavedWindows } from "./window-observations";

export type ComparisonPrefill = {
  publicationId: string;
  track: "model_api" | "consumer_ui";
  intent: "business_loop" | "diagnostic";
  timezone: string;
  windows: SavedWindows;
};

type PrefillRequest = ComparisonPrefill & { nonce: number };

const PublicationContext = createContext<{
  selectedPublication: string;
  setSelectedPublication: (id: string) => void;
  retestPublicationId?: string;
  prefill: PrefillRequest | null;
  requestPrefill: (preset: ComparisonPrefill) => void;
} | null>(null);

export function PublicationSelection({
  initialId, verifiedIds, children,
}: {
  initialId?: string;
  verifiedIds: readonly string[];
  children: ReactNode;
}) {
  const [selectedPublication, setSelectedPublication] = useState(initialId ?? "");
  const [prefill, setPrefill] = useState<PrefillRequest | null>(null);
  const retestPublicationId = verifiedIds.find((id) => id === selectedPublication);

  function requestPrefill(preset: ComparisonPrefill) {
    setSelectedPublication(preset.publicationId);
    setPrefill((previous) => ({ ...preset, nonce: (previous?.nonce ?? 0) + 1 }));
    queueMicrotask(() => {
      const heading = document.getElementById("comparison-heading");
      heading?.scrollIntoView({ block: "start" });
      heading?.focus({ preventScroll: true });
    });
  }

  return (
    <PublicationContext value={{ selectedPublication, setSelectedPublication, retestPublicationId, prefill, requestPrefill }}>
      {children}
    </PublicationContext>
  );
}

export function usePublicationSelection() {
  const selection = useContext(PublicationContext);
  if (!selection) throw new Error("ComparisonForm requires PublicationSelection");
  return selection;
}

export function TodoPrefillLink({
  href,
  preset,
  label,
  className,
}: {
  href: string;
  preset: ComparisonPrefill;
  label: string;
  className: string;
}) {
  const selection = useContext(PublicationContext);
  return (
    <Link
      href={href}
      prefetch={false}
      className={className}
      onClick={() => selection?.requestPrefill(preset)}
    >
      {label}
    </Link>
  );
}

export function RetestMonitoringLink({ brandId, label, className }: {
  brandId: string;
  label: string;
  className: string;
}) {
  const publicationId = useContext(PublicationContext)?.retestPublicationId;
  const query = new URLSearchParams({ brandId });
  if (publicationId) query.set("publicationId", publicationId);
  return (
    <Link href={`/dashboard/monitoring/new?${query}`} prefetch={false} className={className}>
      {label}
    </Link>
  );
}
