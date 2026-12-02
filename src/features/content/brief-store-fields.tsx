"use client";

import { useRef, useState } from "react";
import type { BriefStore } from "./contracts";

export function BriefStoreFields({
  stores,
  initialStoreId,
  initialBoundary,
  fieldClass,
  label,
  noStoreLabel,
  boundaryLabel,
  serviceAreaLabel,
  mismatchMessage,
  serverError,
}: {
  stores: BriefStore[];
  initialStoreId?: string;
  initialBoundary: string;
  fieldClass: string;
  label: string;
  noStoreLabel: string;
  boundaryLabel: string;
  serviceAreaLabel: string;
  mismatchMessage: string;
  serverError?: string;
}) {
  const [storeId, setStoreId] = useState(initialStoreId ?? "");
  const [boundary, setBoundary] = useState(initialBoundary);
  const [changed, setChanged] = useState(false);
  const boundaryInput = useRef<HTMLInputElement>(null);
  const store = stores.find((item) => item.id === storeId);
  const mismatch = store && boundary.trim() !== store.serviceArea;
  const error = mismatch ? mismatchMessage : changed ? undefined : serverError;

  return (
    <>
      {stores.length > 0 ? (
        <label className="block min-w-0 break-words text-sm" htmlFor="brief-store">
          <span className="mb-1 block text-muted-foreground">{label}</span>
          <select
            id="brief-store"
            name="storeId"
            className={`${fieldClass} scroll-mt-28`}
            value={storeId}
            onChange={(event) => {
              const nextId = event.target.value;
              const next = stores.find((item) => item.id === nextId);
              const nextBoundary = next?.serviceArea ?? (initialStoreId ? "" : initialBoundary);
              setStoreId(nextId);
              setBoundary(nextBoundary);
              setChanged(true);
              if (boundaryInput.current) {
                boundaryInput.current.value = nextBoundary;
                boundaryInput.current.setCustomValidity("");
              }
            }}
          >
            <option value="">{noStoreLabel}</option>
            {stores.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </label>
      ) : null}
      <label className="block min-w-0 break-words text-sm" htmlFor="brief-boundary">
        <span className="mb-1 block text-muted-foreground">{store ? serviceAreaLabel : boundaryLabel}</span>
        <input
          ref={boundaryInput}
          id="brief-boundary"
          name="applicableBoundary"
          defaultValue={initialBoundary}
          className={`${fieldClass} scroll-mt-28`}
          aria-invalid={Boolean(mismatch) || undefined}
          aria-describedby={error ? "brief-store-error" : undefined}
          maxLength={1_000}
          onChange={(event) => {
            const value = event.target.value;
            setBoundary(value);
            setChanged(true);
            event.target.setCustomValidity(store && value.trim() !== store.serviceArea ? mismatchMessage : "");
          }}
        />
      </label>
      {error ? (
        <p id="brief-store-error" role="alert" className="text-sm text-destructive [overflow-wrap:anywhere] sm:col-span-2">
          {error}{mismatch && store ? ` ${store.serviceArea}` : ""}
        </p>
      ) : null}
    </>
  );
}
