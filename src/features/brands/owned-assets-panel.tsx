"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatDateTime } from "@/lib/i18n/format";
import type { Locale } from "@/lib/i18n/locale";
import type { Messages } from "@/lib/i18n/server";
import { createOperationId } from "@/lib/operation-id";
import { ownedAssetRecordTypes, type OwnedAssetCommand, type OwnedAssetRecord, type OwnedAssetRecordType } from "./owned-assets-contracts";

const selectClass = "h-10 w-full min-w-0 rounded-lg border border-input bg-background px-3 text-sm focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";
const actionButtonClass = "h-auto min-h-10 max-w-full whitespace-normal text-left";

export function BrandOwnedAssetsPanel({
  brandId,
  assets,
  canWrite,
  locale,
  messages,
}: {
  brandId: string;
  assets: OwnedAssetRecord[];
  canWrite: boolean;
  locale: Locale;
  messages: Messages["brands"];
}) {
  const router = useRouter();
  const [recordType, setRecordType] = useState<OwnedAssetRecordType>("owned_account");
  const [rawUrl, setRawUrl] = useState("");
  const [platformName, setPlatformName] = useState("");
  const [proofNote, setProofNote] = useState("");
  const [createOpId, setCreateOpId] = useState(() => createOperationId());
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [revokeReason, setRevokeReason] = useState("");
  const [revokeOpId, setRevokeOpId] = useState(() => createOperationId());
  const [pending, start] = useTransition();

  const endpoint = `/api/brands/${encodeURIComponent(brandId)}/owned-assets`;

  function save(command: OwnedAssetCommand) {
    setError(null);
    setStatusMessage(null);
    start(async () => {
      try {
        const response = await fetch(endpoint, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(command),
        });
        const body = await response.json() as {
          asset?: OwnedAssetRecord;
          error?: { message?: string };
        };
        if (!response.ok || !body.asset) {
          setError(body.error?.message ?? messages.ownedAssetErr_SERVICE_UNAVAILABLE);
          if (response.status === 409) router.refresh();
          return;
        }
        if (command.action === "create") {
          setRawUrl("");
          setPlatformName("");
          setProofNote("");
          setCreateOpId(createOperationId());
        } else {
          setRevokingId(null);
          setRevokeReason("");
        }
        setStatusMessage(body.asset.status === "active" ? messages.ownedAssetSaved : messages.ownedAssetRevokedNotice);
        router.refresh();
      } catch {
        setError(messages.ownedAssetErr_SERVICE_UNAVAILABLE);
      }
    });
  }

  function handleCreate(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    save({ action: "create", operationId: createOpId, recordType, rawUrl, platformName, proofNote });
  }

  function handleRevoke(assetId: string) {
    save({ action: "revoke", operationId: revokeOpId, assetId, reason: revokeReason.trim() || null });
  }

  const recordTypeLabel = (value: OwnedAssetRecordType) =>
    value === "owned_domain" ? messages.ownedAssetTypeDomain : messages.ownedAssetTypeAccount;

  return (
    <section id="owned-assets" tabIndex={-1} aria-labelledby="owned-assets-heading" className="min-w-0 scroll-mt-20 space-y-5 rounded-xl border bg-card p-5 sm:p-6">
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="owned-assets-heading" className="break-words text-lg font-semibold">{messages.ownedAssetsTitle}</h2>
          {!canWrite && <Badge variant="outline">{messages.ownedAssetsReadOnlyBadge}</Badge>}
        </div>
        <p className="max-w-3xl break-words text-sm leading-6 text-muted-foreground">{messages.ownedAssetsDescription}</p>
        <p className="max-w-3xl break-words text-xs leading-5 text-muted-foreground">{messages.ownedAssetsHistoryNote}</p>
      </div>

      {error && <p role="alert" className="break-words rounded-lg border border-destructive/40 bg-background p-3 text-sm text-destructive">{error}</p>}
      {statusMessage && <p role="status" className="break-words rounded-lg border bg-muted/40 p-3 text-sm">{statusMessage}</p>}

      {canWrite && (
        <form onSubmit={handleCreate} className="min-w-0 space-y-4 rounded-xl border bg-background p-4">
          <h3 className="text-sm font-semibold">{messages.ownedAssetFormTitle}</h3>
          <div className="grid min-w-0 gap-4 sm:grid-cols-2">
            <div className="min-w-0 space-y-1.5">
              <Label htmlFor="owned-asset-type">{messages.ownedAssetTypeLabel}</Label>
              <select
                id="owned-asset-type"
                className={selectClass}
                value={recordType}
                disabled={pending}
                onChange={(event) => {
                  setRecordType(event.target.value as OwnedAssetRecordType);
                  setCreateOpId(createOperationId());
                  setError(null);
                  setStatusMessage(null);
                }}
              >
                {ownedAssetRecordTypes.map((option) => (
                  <option key={option} value={option}>{recordTypeLabel(option)}</option>
                ))}
              </select>
            </div>
            <div className="min-w-0 space-y-1.5">
              <Label htmlFor="owned-asset-platform">{messages.ownedAssetPlatformLabel}</Label>
              <Input
                id="owned-asset-platform"
                className="h-10 min-w-0"
                value={platformName}
                maxLength={80}
                required
                disabled={pending}
                placeholder={messages.ownedAssetPlatformPlaceholder}
                onChange={(event) => {
                  setPlatformName(event.target.value);
                  setCreateOpId(createOperationId());
                  setError(null);
                  setStatusMessage(null);
                }}
              />
            </div>
          </div>
          <div className="min-w-0 space-y-1.5">
            <Label htmlFor="owned-asset-url">{messages.ownedAssetUrlLabel}</Label>
            <Input
              id="owned-asset-url"
              type="url"
              className="h-10 min-w-0"
              value={rawUrl}
              maxLength={2048}
              required
              disabled={pending}
              placeholder={recordType === "owned_domain" ? messages.ownedAssetDomainPlaceholder : messages.ownedAssetAccountPlaceholder}
              onChange={(event) => {
                setRawUrl(event.target.value);
                setCreateOpId(createOperationId());
                setError(null);
                setStatusMessage(null);
              }}
            />
            <p className="break-words text-xs leading-5 text-muted-foreground">{messages.ownedAssetUrlHint}</p>
          </div>
          <div className="min-w-0 space-y-1.5">
            <Label htmlFor="owned-asset-proof">{messages.ownedAssetProofLabel}</Label>
            <textarea
              id="owned-asset-proof"
              className="min-h-20 w-full min-w-0 rounded-lg border border-input bg-background px-3 py-2 text-sm focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50"
              rows={2}
              value={proofNote}
              minLength={2}
              maxLength={500}
              required
              disabled={pending}
              placeholder={messages.ownedAssetProofPlaceholder}
              onChange={(event) => {
                setProofNote(event.target.value);
                setCreateOpId(createOperationId());
                setError(null);
                setStatusMessage(null);
              }}
            />
          </div>
          <Button type="submit" className={actionButtonClass} disabled={pending}>
            {pending ? messages.ownedAssetSubmitting : messages.ownedAssetSubmit}
          </Button>
        </form>
      )}

      {assets.length === 0 ? (
        <p className="rounded-xl border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">
          {messages.ownedAssetsEmpty}
        </p>
      ) : (
        <ul className="min-w-0 space-y-3">
          {assets.map((asset) => {
            const isRevoking = revokingId === asset.id;
            return (
              <li key={asset.id} className="min-w-0 space-y-3 rounded-xl border bg-background p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <Badge variant={asset.status === "active" ? "secondary" : "outline"}>
                      {asset.status === "active" ? messages.ownedAssetStatusActive : messages.ownedAssetStatusRevoked}
                    </Badge>
                    <Badge variant="outline">{recordTypeLabel(asset.recordType)}</Badge>
                    <span className="wrap-anywhere text-sm font-medium">{asset.platformName}</span>
                  </div>
                  <time dateTime={asset.createdAt} className="text-xs text-muted-foreground">
                    {formatDateTime(locale, new Date(asset.createdAt))}
                  </time>
                </div>
                <dl className="grid min-w-0 gap-2 text-sm">
                  <div className="min-w-0">
                    <dt className="text-xs text-muted-foreground">{messages.ownedAssetNormalizedLabel}</dt>
                    <dd className="break-all font-mono text-xs leading-5">{asset.normalizedTarget}</dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-xs text-muted-foreground">{messages.ownedAssetProofLabel}</dt>
                    <dd className="whitespace-pre-wrap break-words text-muted-foreground">{asset.proofNote}</dd>
                  </div>
                  {asset.status === "revoked" && asset.revokedAt && (
                    <div className="min-w-0">
                      <dt className="text-xs text-muted-foreground">{messages.ownedAssetRevokedAtLabel}</dt>
                      <dd className="break-words text-xs text-muted-foreground">
                        <time dateTime={asset.revokedAt}>{formatDateTime(locale, new Date(asset.revokedAt))}</time>
                        {asset.revokeReason ? ` · ${asset.revokeReason}` : ""}
                      </dd>
                    </div>
                  )}
                </dl>
                {canWrite && asset.status === "active" && (
                  isRevoking ? (
                    <div className="space-y-3 border-t pt-3">
                      <div className="space-y-1.5">
                        <Label htmlFor={`revoke-reason-${asset.id}`}>{messages.ownedAssetRevokeReasonLabel}</Label>
                        <Input
                          id={`revoke-reason-${asset.id}`}
                          className="h-10 min-w-0"
                          value={revokeReason}
                          maxLength={500}
                          disabled={pending}
                          placeholder={messages.ownedAssetRevokeReasonPlaceholder}
                          onChange={(event) => {
                            setRevokeReason(event.target.value);
                            setRevokeOpId(createOperationId());
                            setError(null);
                          }}
                        />
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <Button
                          type="button"
                          variant="destructive"
                          className={actionButtonClass}
                          disabled={pending}
                          onClick={() => handleRevoke(asset.id)}
                        >
                          {pending ? messages.ownedAssetRevoking : messages.ownedAssetConfirmRevoke}
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          className={actionButtonClass}
                          disabled={pending}
                          onClick={() => {
                            setRevokingId(null);
                            setRevokeReason("");
                            setError(null);
                          }}
                        >
                          {messages.ownedAssetCancelRevoke}
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <div className="border-t pt-3">
                      <Button
                        type="button"
                        variant="outline"
                        className={actionButtonClass}
                        disabled={pending}
                        onClick={() => {
                          setRevokingId(asset.id);
                          setRevokeReason("");
                          setRevokeOpId(createOperationId());
                          setError(null);
                          setStatusMessage(null);
                        }}
                      >
                        {messages.ownedAssetRevoke}
                      </Button>
                    </div>
                  )
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
