"use client";

import { useState, type ReactNode } from "react";
import { normalizeUrl } from "../evidence/normalize-url";

type Candidate = {
  id: string;
  targetAccount: string;
  pageUrl: string;
  effectiveAt: string | null;
};

export function PublicationTargetFields({
  candidates,
  children,
  inputClass,
  labels,
}: {
  candidates: Candidate[];
  children: ReactNode;
  inputClass: string;
  labels: {
    pageUrl: string;
    targetAccount: string;
    predecessor: string;
    hint: string;
    empty: string;
  };
}) {
  const [pageUrl, setPageUrl] = useState("");
  const [targetAccount, setTargetAccount] = useState("");
  const normalizedUrl = normalizeUrl(pageUrl.trim());
  const account = targetAccount.trim();
  const matches = candidates.filter((item) => (
    (!account || item.targetAccount === account)
    && (!normalizedUrl || normalizeUrl(item.pageUrl) === normalizedUrl)
  ));

  return (
    <>
      <label className="block min-w-0 text-sm sm:col-span-2">
        <span className="mb-1 block text-muted-foreground">{labels.pageUrl}</span>
        <input
          id="publication-backfill-url"
          name="pageUrl"
          required
          placeholder="https://example.com/published"
          className={inputClass}
          value={pageUrl}
          onChange={(event) => setPageUrl(event.target.value)}
        />
      </label>
      <label className="block min-w-0 text-sm">
        <span className="mb-1 block text-muted-foreground">{labels.targetAccount}</span>
        <input
          name="targetAccount"
          required
          className={inputClass}
          value={targetAccount}
          onChange={(event) => setTargetAccount(event.target.value)}
        />
      </label>
      {children}
      <div className="min-w-0 space-y-1 text-sm sm:col-span-2">
        <label htmlFor="publication-predecessor" className="block text-muted-foreground">{labels.predecessor}</label>
        <input
          id="publication-predecessor"
          name="predecessorId"
          list="publication-predecessors"
          maxLength={36}
          aria-describedby={matches.length ? "publication-predecessor-hint" : "publication-predecessor-hint publication-predecessor-empty"}
          className={inputClass}
        />
        <datalist id="publication-predecessors">
          {matches.map((item) => (
            <option key={item.id} value={item.id} label={`${item.targetAccount} · ${item.pageUrl} · ${item.effectiveAt}`} />
          ))}
        </datalist>
        <p id="publication-predecessor-hint" className="break-words text-muted-foreground">{labels.hint}</p>
        <div role="status" className="break-words text-muted-foreground">
          {matches.length === 0 ? <p id="publication-predecessor-empty">{labels.empty}</p> : null}
        </div>
      </div>
    </>
  );
}
