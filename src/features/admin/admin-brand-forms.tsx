"use client";

import { useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { loginPath } from "@/lib/auth/return-to";
import { useLocale } from "@/lib/i18n/client";
import { formatDateTime, formatNumber } from "@/lib/i18n/format";
import type { Messages } from "@/lib/i18n/server";
import { createTranslator } from "@/lib/i18n/translate";
import { createOperationId } from "@/lib/operation-id";
import { brandFieldsSchema, type BrandFields } from "../brands/contracts";
import {
  adminErrorStatuses,
  type AdminBrandMemberItem,
  type AdminError,
} from "./contracts";

function lines(value: string) {
  return value.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
}

function accountPayload(raw: string) {
  const value = raw.trim();
  return value.includes("@") ? { email: value } : { userId: value };
}

function isErrorCode(code: unknown): code is AdminError {
  return typeof code === "string" && code in adminErrorStatuses;
}

const fieldClass = "w-full min-w-0 rounded-md border border-input bg-background px-3 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";
const selectClass = "h-10 w-full min-w-0 rounded-md border border-input bg-background px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

export function AdminBrandProfileForm({
  brandId,
  revision,
  active,
  fields,
  messages,
}: {
  brandId: string;
  revision: number;
  active: boolean;
  fields: BrandFields;
  messages: Messages["admin"];
}) {
  const { locale } = useLocale();
  const t = createTranslator(locale, messages);
  const router = useRouter();
  const composing = useRef(false);
  const [name, setName] = useState(fields.name);
  const [description, setDescription] = useState(fields.description);
  const [website, setWebsite] = useState(fields.website);
  const [aliases, setAliases] = useState(fields.aliases.join("\n"));
  const [region, setRegion] = useState(fields.region);
  const [language, setLanguage] = useState(fields.language);
  const [competitors, setCompetitors] = useState(fields.competitors.join("\n"));
  const [questions, setQuestions] = useState(fields.questions.join("\n"));
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (composing.current || pending || !active) return;
    setError(null);
    setSavedNotice(null);

    const parsed = brandFieldsSchema.safeParse({
      name,
      description,
      website,
      aliases: lines(aliases),
      region,
      language,
      competitors: lines(competitors),
      questions: lines(questions),
    });
    if (!parsed.success) {
      setError(t("INVALID_INPUT"));
      return;
    }

    setPending(true);
    try {
      const response = await fetch(`/api/admin/brands/${encodeURIComponent(brandId)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "updateProfile",
          operationId: createOperationId(),
          expectedBrandRevision: revision,
          fields: parsed.data,
        }),
      });
      if (response.status === 401) {
        window.location.replace(loginPath(`/dashboard/admin/brands/${brandId}`, "session-required"));
        return;
      }
      const body = await response.json() as {
        mutation?: { revision: number; entityVersion: number };
        error?: { code?: string };
      };
      if (!response.ok || !body.mutation) {
        setError(isErrorCode(body.error?.code) ? t(body.error.code) : t("SERVICE_UNAVAILABLE"));
        return;
      }
      setSavedNotice(t("profileSaved", {
        version: formatNumber(locale, body.mutation.entityVersion),
        revision: formatNumber(locale, body.mutation.revision),
      }));
      router.refresh();
    } catch {
      setError(t("SERVICE_UNAVAILABLE"));
    } finally {
      setPending(false);
    }
  }

  return (
    <form
      onSubmit={onSubmit}
      onCompositionStart={() => { composing.current = true; }}
      onCompositionEnd={() => { composing.current = false; }}
      className="min-w-0 space-y-4 rounded-xl border bg-card p-5"
    >
      <div className="space-y-1">
        <h2 className="text-lg font-semibold">{t("profileHeading")}</h2>
        <p className="text-sm leading-6 text-muted-foreground">{t("profileNote")}</p>
      </div>
      {error && (
        <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive">
          {error}
        </p>
      )}
      {savedNotice && (
        <p role="status" className="rounded-lg border bg-muted/40 px-3 py-2 text-sm font-medium">
          {savedNotice}
        </p>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="min-w-0 space-y-2 sm:col-span-2">
          <Label htmlFor="admin-brand-name">{t("fieldName")}</Label>
          <Input
            id="admin-brand-name"
            name="name"
            required
            disabled={!active || pending}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </div>
        <div className="min-w-0 space-y-2 sm:col-span-2">
          <Label htmlFor="admin-brand-description">{t("fieldDescription")}</Label>
          <textarea
            id="admin-brand-description"
            name="description"
            rows={3}
            required
            disabled={!active || pending}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            className={fieldClass}
          />
        </div>
        <div className="min-w-0 space-y-2 sm:col-span-2">
          <Label htmlFor="admin-brand-website">{t("fieldWebsite")}</Label>
          <Input
            id="admin-brand-website"
            name="website"
            type="url"
            disabled={!active || pending}
            value={website}
            onChange={(event) => setWebsite(event.target.value)}
          />
        </div>
        <div className="min-w-0 space-y-2">
          <Label htmlFor="admin-brand-region">{t("fieldRegion")}</Label>
          <Input
            id="admin-brand-region"
            name="region"
            required
            disabled={!active || pending}
            value={region}
            onChange={(event) => setRegion(event.target.value)}
          />
        </div>
        <div className="min-w-0 space-y-2">
          <Label htmlFor="admin-brand-language">{t("fieldLanguage")}</Label>
          <Input
            id="admin-brand-language"
            name="language"
            required
            disabled={!active || pending}
            value={language}
            onChange={(event) => setLanguage(event.target.value)}
          />
        </div>
        <div className="min-w-0 space-y-2">
          <Label htmlFor="admin-brand-aliases">{t("fieldAliases")}</Label>
          <textarea
            id="admin-brand-aliases"
            name="aliases"
            rows={3}
            disabled={!active || pending}
            value={aliases}
            onChange={(event) => setAliases(event.target.value)}
            className={fieldClass}
          />
        </div>
        <div className="min-w-0 space-y-2">
          <Label htmlFor="admin-brand-competitors">{t("fieldCompetitors")}</Label>
          <textarea
            id="admin-brand-competitors"
            name="competitors"
            rows={3}
            disabled={!active || pending}
            value={competitors}
            onChange={(event) => setCompetitors(event.target.value)}
            className={fieldClass}
          />
        </div>
        <div className="min-w-0 space-y-2 sm:col-span-2">
          <Label htmlFor="admin-brand-questions">{t("fieldQuestions")}</Label>
          <textarea
            id="admin-brand-questions"
            name="questions"
            rows={4}
            disabled={!active || pending}
            value={questions}
            onChange={(event) => setQuestions(event.target.value)}
            className={fieldClass}
          />
        </div>
      </div>
      <Button type="submit" disabled={!active || pending} className="h-auto min-h-10 whitespace-normal py-2">
        {pending ? t("savingProfile") : t("saveProfile")}
      </Button>
    </form>
  );
}

export function AdminBrandMembersPanel({
  brandId,
  active,
  members,
  messages,
}: {
  brandId: string;
  active: boolean;
  members: AdminBrandMemberItem[];
  messages: Messages["admin"];
}) {
  const { locale } = useLocale();
  const t = createTranslator(locale, messages);
  const router = useRouter();
  const [account, setAccount] = useState("");
  const [role, setRole] = useState<"owner" | "member" | "read_only">("member");
  const [pendingKey, setPendingKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const roleText = (value: "owner" | "member" | "read_only") =>
    value === "owner" ? t("roleOwner") : value === "member" ? t("roleMember") : t("roleReadOnly");

  async function mutate(key: string, payload: unknown, successMessage: string) {
    if (pendingKey) return;
    setPendingKey(key);
    setError(null);
    setNotice(null);
    try {
      const response = await fetch(`/api/admin/brands/${encodeURIComponent(brandId)}/members`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (response.status === 401) {
        window.location.replace(loginPath(`/dashboard/admin/brands/${brandId}`, "session-required"));
        return;
      }
      const body = await response.json() as { ok?: boolean; error?: { code?: string } };
      if (!response.ok || !body.ok) {
        setError(isErrorCode(body.error?.code) ? t(body.error.code) : t("SERVICE_UNAVAILABLE"));
        return;
      }
      setNotice(successMessage);
      if (key === "grant") setAccount("");
      router.refresh();
    } catch {
      setError(t("SERVICE_UNAVAILABLE"));
    } finally {
      setPendingKey(null);
    }
  }

  async function onGrant(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = account.trim();
    if (!trimmed || !active) {
      setError(t("INVALID_INPUT"));
      return;
    }
    await mutate("grant", { action: "grantMember", ...accountPayload(trimmed), role }, t("grantSaved"));
  }

  return (
    <section aria-labelledby="admin-members-heading" className="min-w-0 space-y-5 rounded-xl border bg-card p-5">
      <h2 id="admin-members-heading" className="text-lg font-semibold">{t("membersHeading")}</h2>
      {error && (
        <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="rounded-lg border bg-muted/40 px-3 py-2 text-sm font-medium">
          {notice}
        </p>
      )}
      {members.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("membersEmpty")}</p>
      ) : (
        <ul className="space-y-3">
          {members.map((member) => {
            const statusLabel = member.active !== 1
              ? t("memberStatusRevoked")
              : member.expired
                ? t("memberStatusExpired")
                : t("memberStatusActive");
            return (
              <li key={member.grantId} className="min-w-0 space-y-2 rounded-lg border bg-background p-4 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-medium wrap-anywhere">{member.userName}</p>
                    <p className="text-muted-foreground wrap-anywhere">{member.userEmail} · {member.userId}</p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Badge variant="outline">{roleText(member.role)}</Badge>
                    <Badge variant={member.active === 1 && !member.expired ? "secondary" : "outline"}>{statusLabel}</Badge>
                  </div>
                </div>
                {member.expiresAt && (
                  <p className="text-xs text-muted-foreground">{formatDateTime(locale, new Date(member.expiresAt))}</p>
                )}
                {member.active === 1 && (
                  <div className="flex flex-wrap gap-2 pt-1">
                    {active && member.role === "member" && !member.expired && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={Boolean(pendingKey)}
                        onClick={() => void mutate(`promote:${member.grantId}`, { action: "promoteMember", grantId: member.grantId }, t("memberPromoted"))}
                      >
                        {pendingKey === `promote:${member.grantId}` ? t("memberMutating") : t("promoteAction")}
                      </Button>
                    )}
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={Boolean(pendingKey)}
                      onClick={() => void mutate(`revoke:${member.grantId}`, { action: "revokeMember", grantId: member.grantId }, t("memberRevoked"))}
                    >
                      {pendingKey === `revoke:${member.grantId}` ? t("memberMutating") : t("revokeAction")}
                    </Button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {active && (
        <form onSubmit={onGrant} className="space-y-4 border-t pt-4">
          <h3 className="font-medium">{t("grantMemberHeading")}</h3>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="min-w-0 space-y-2">
              <Label htmlFor="admin-member-account">{t("accountInputLabel")}</Label>
              <Input
                id="admin-member-account"
                name="account"
                required
                placeholder={t("accountInputPlaceholder")}
                disabled={Boolean(pendingKey)}
                value={account}
                onChange={(event) => setAccount(event.target.value)}
              />
            </div>
            <div className="min-w-0 space-y-2">
              <Label htmlFor="admin-member-role">{t("roleLabel")}</Label>
              <select
                id="admin-member-role"
                name="role"
                disabled={Boolean(pendingKey)}
                value={role}
                onChange={(event) => setRole(event.target.value as "owner" | "member" | "read_only")}
                className={selectClass}
              >
                <option value="owner">{t("roleOwner")}</option>
                <option value="member">{t("roleMember")}</option>
                <option value="read_only">{t("roleReadOnly")}</option>
              </select>
            </div>
          </div>
          <Button type="submit" variant="outline" disabled={Boolean(pendingKey)} className="h-auto min-h-10 whitespace-normal py-2">
            {pendingKey === "grant" ? t("granting") : t("grantAction")}
          </Button>
        </form>
      )}
    </section>
  );
}
