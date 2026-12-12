"use client";

import Link from "next/link";
import { createContext, useContext, useState, type ReactNode } from "react";

const PublicationContext = createContext<{
  selectedPublication: string;
  setSelectedPublication: (id: string) => void;
  retestPublicationId?: string;
} | null>(null);

export function PublicationSelection({
  initialId, verifiedIds, children,
}: {
  initialId?: string;
  verifiedIds: readonly string[];
  children: ReactNode;
}) {
  const [selectedPublication, setSelectedPublication] = useState(initialId ?? "");
  const retestPublicationId = verifiedIds.find((id) => id === selectedPublication);
  return (
    <PublicationContext value={{ selectedPublication, setSelectedPublication, retestPublicationId }}>
      {children}
    </PublicationContext>
  );
}

export function usePublicationSelection() {
  const selection = useContext(PublicationContext);
  if (!selection) throw new Error("ComparisonForm requires PublicationSelection");
  return selection;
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
