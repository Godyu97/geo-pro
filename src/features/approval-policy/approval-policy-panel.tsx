"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { loginPath } from "@/lib/auth/return-to";
import { useLocale } from "@/lib/i18n/client";
import type { Messages } from "@/lib/i18n/server";
import { createTranslator } from "@/lib/i18n/translate";
import { approvalErrors, type ApprovalDutyView, type ApprovalError, type ApprovalPolicyView } from "./contracts.ts";

type Translator = (key: keyof Messages["approvalPolicy"]) => string;
type Notice = { kind: "status" | "alert"; text: string };

const selectClass = "h-10 w-full min-w-0 rounded-lg border border-input bg-background px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

function roleText(role: ApprovalPolicyView["role"], t: Translator) {
  if (role === null) return t("rolePlatformAdmin");
  if (role === "owner") return t("roleOwner");
  if (role === "read_only") return t("roleReadOnly");
  return t("roleMember");
}

function dutyLabel(duty: ApprovalDutyView) {
  if (duty.name) return duty.email ? `${duty.name} (${duty.email})` : duty.name;
  return duty.userId;
}

export function ApprovalPolicyPanel({ labels, policies, messages, returnPath = "/dashboard/settings/approval-policy" }: {
  labels: { brandId: string; name: string }[];
  policies: ApprovalPolicyView[];
  messages: Messages["approvalPolicy"];
  returnPath?: string;
}) {
  const { locale } = useLocale();
  const t = createTranslator(locale, messages);
  const labelFor = (brandId: string) => labels.find((label) => label.brandId === brandId)?.name ?? brandId;

  if (policies.length === 0) return <p className="rounded-xl border border-dashed bg-card p-4 text-sm leading-6 text-muted-foreground">{t("noBrands")}</p>;

  return (
    <section id="approval-policies" tabIndex={-1} aria-label={t("viewPolicies")}
      className="min-w-0 scroll-mt-5 space-y-6 rounded-xl focus-visible:outline-2 focus-visible:outline-ring">
      <p className="max-w-3xl text-sm leading-6 text-muted-foreground">{t("historicalNote")}</p>
      {policies.map((policy) => (
        policy.canManage
          ? <PolicyForm key={policy.brandId} label={labelFor(policy.brandId)} policy={policy} t={t} returnPath={returnPath} />
          : <ReadOnlyPolicyCard key={policy.brandId} label={labelFor(policy.brandId)} policy={policy} t={t} />
      ))}
    </section>
  );
}

function ReadOnlyPolicyCard({ label, policy, t }: {
  label: string;
  policy: ApprovalPolicyView;
  t: Translator;
}) {
  return (
    <article className="min-w-0 space-y-4 rounded-xl border bg-card p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="space-y-1">
          <h2 className="font-medium wrap-anywhere">{label}</h2>
          <p className="text-sm text-muted-foreground">{t("version")}: {policy.version}</p>
        </div>
        <Badge variant="outline">{t("roleLabel")}: {roleText(policy.role, t)}</Badge>
      </div>
      <p role="status" className="rounded-lg border bg-muted/40 p-3 text-sm leading-6 text-muted-foreground">
        {t("readOnlyNotice")}
      </p>
      <div className="space-y-1 text-sm">
        <p className="font-medium">{policy.dualControl ? t("dualControlEnabled") : t("dualControlDisabled")}</p>
        <p className="text-muted-foreground">{t("dualControlHint")}</p>
      </div>
      <ul className="space-y-2 text-sm">
        {policy.duties.length === 0 ? <li className="text-muted-foreground">{t("empty")}</li> : policy.duties.map((duty) => (
          <li key={duty.userId} className="flex flex-wrap items-center gap-2 rounded-lg border p-2.5">
            <span className="min-w-0 font-medium wrap-anywhere">{dutyLabel(duty)}</span>
            <Badge variant={duty.factApprover ? "default" : "secondary"}>
              {duty.factApprover ? t("factApprover") : t("factClosed")}
            </Badge>
            <Badge variant={duty.contentApprover ? "default" : "secondary"}>
              {duty.contentApprover ? t("contentApprover") : t("contentClosed")}
            </Badge>
          </li>
        ))}
      </ul>
    </article>
  );
}

function PolicyForm({ label, policy, t, returnPath }: {
  label: string;
  policy: ApprovalPolicyView;
  t: Translator;
  returnPath: string;
}) {
  const router = useRouter();
  const [syncedVersion, setSyncedVersion] = useState(policy.version);
  const [dualControl, setDualControl] = useState(policy.dualControl);
  const [duties, setDuties] = useState<ApprovalDutyView[]>(policy.duties);
  const [selectedUserId, setSelectedUserId] = useState("");
  const [addFact, setAddFact] = useState(false);
  const [addContent, setAddContent] = useState(false);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);

  if (syncedVersion !== policy.version) {
    setSyncedVersion(policy.version);
    setDualControl(policy.dualControl);
    setDuties(policy.duties);
  }

  const selectableMembers = policy.members.filter((member) => member.role !== "read_only");
  const memberFor = (userId: string) => policy.members.find((member) => member.userId === userId);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    if (selectedUserId && !addFact && !addContent) {
      setNotice({ kind: "alert", text: t("INVALID_INPUT") });
      return;
    }
    const chosen = selectedUserId ? memberFor(selectedUserId) : undefined;
    const next = selectedUserId
      ? [
        ...duties.filter((item) => item.userId !== selectedUserId),
        {
          userId: selectedUserId,
          factApprover: addFact,
          contentApprover: addContent,
          ...(chosen ? { name: chosen.name, email: chosen.email } : {}),
        },
      ]
      : duties;
    setPending(true);
    setNotice(null);
    try {
      const response = await fetch("/api/settings/approval-policy", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          brandId: policy.brandId,
          dualControl,
          duties: next.map(({ userId, factApprover, contentApprover }) => ({
            userId,
            factApprover,
            contentApprover,
          })),
        }),
      });
      if (!response.ok) {
        if (response.status === 401) {
          window.location.replace(loginPath(returnPath, "session-required"));
          return;
        }
        const body = await response.json() as { error?: { code?: ApprovalError } };
        const code = body.error?.code;
        setNotice({ kind: "alert", text: code && code in approvalErrors ? t(code) : t("SERVICE_UNAVAILABLE") });
        return;
      }
      const saved = await response.json() as ApprovalPolicyView;
      setSyncedVersion(saved.version);
      setDualControl(saved.dualControl);
      setDuties(saved.duties);
      setSelectedUserId("");
      setAddFact(false);
      setAddContent(false);
      setNotice({ kind: "status", text: t("saved") });
      router.refresh();
    } catch {
      setNotice({ kind: "alert", text: t("SERVICE_UNAVAILABLE") });
    } finally {
      setPending(false);
    }
  }

  return (
    <form onSubmit={save} className="min-w-0 space-y-4 rounded-xl border bg-card p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="space-y-1">
          <h2 className="font-medium wrap-anywhere">{label}</h2>
          <p className="text-sm text-muted-foreground">{t("version")}: {policy.version}</p>
        </div>
        <Badge variant="outline">{t("roleLabel")}: {roleText(policy.role, t)}</Badge>
      </div>
      {notice && (
        <p
          role={notice.kind}
          className={notice.kind === "alert"
            ? "rounded-lg border border-destructive/30 bg-card p-3 text-sm leading-6 text-destructive"
            : "rounded-lg border bg-card p-3 text-sm leading-6"}
        >
          {notice.text}
        </p>
      )}
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" checked={dualControl} onChange={(event) => setDualControl(event.target.checked)} />
        <span>
          <span className="font-medium">{t("dualControl")}</span>
          <span className="block text-muted-foreground">{t("dualControlHint")}</span>
        </span>
      </label>
      <ul className="space-y-2 text-sm">
        {duties.length === 0 ? <li className="text-muted-foreground">{t("empty")}</li> : duties.map((duty) => (
          <li key={duty.userId} className="flex flex-wrap items-center gap-2 rounded-lg border p-2.5">
            <span className="min-w-0 font-medium wrap-anywhere">{dutyLabel(duty)}</span>
            <Badge variant={duty.factApprover ? "default" : "secondary"}>
              {duty.factApprover ? t("factApprover") : t("factClosed")}
            </Badge>
            <Badge variant={duty.contentApprover ? "default" : "secondary"}>
              {duty.contentApprover ? t("contentApprover") : t("contentClosed")}
            </Badge>
            <Button type="button" variant="outline" onClick={() => setDuties(duties.filter((item) => item.userId !== duty.userId))}>
              {t("removeDuty")}
            </Button>
          </li>
        ))}
      </ul>
      {selectableMembers.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("noEligibleMembers")}</p>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="space-y-1 text-sm sm:col-span-2">
            <span className="font-medium">{t("memberUser")}</span>
            <select
              name="userId"
              value={selectedUserId}
              disabled={pending}
              onChange={(event) => setSelectedUserId(event.target.value)}
              className={selectClass}
            >
              <option value="">{t("selectMemberPlaceholder")}</option>
              {selectableMembers.map((member) => (
                <option key={member.userId} value={member.userId}>
                  {member.name} ({member.email}) · {roleText(member.role, t)}
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="factApprover" checked={addFact} onChange={(event) => setAddFact(event.target.checked)} />
            <span>{t("factApprover")}</span>
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="contentApprover" checked={addContent} onChange={(event) => setAddContent(event.target.checked)} />
            <span>{t("contentApprover")}</span>
          </label>
        </div>
      )}
      <Button type="submit" disabled={pending}>{pending ? t("saving") : t("save")}</Button>
    </form>
  );
}
