"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { loginPath } from "@/lib/auth/return-to";
import type { Messages } from "@/lib/i18n/server";
import { createOperationId } from "@/lib/operation-id";
import { optimizationDetailHref, optimizationListHref } from "../optimization/filters";
import { entityTaskErrors, entityTaskResultSchema, type EntityTaskSource } from "./contracts";
import type { EntityTaskLink } from "./task-links";

const actionClass = "h-auto min-h-10 max-w-full whitespace-normal text-left aria-disabled:opacity-60";

export function EntityTaskAction({ brandId, source, sourceId, currentPath, canConvert, link, messages }: {
  brandId: string;
  source: EntityTaskSource;
  sourceId: string;
  currentPath: string;
  canConvert: boolean;
  link?: EntityTaskLink;
  messages: Messages["entityOptimization"];
}) {
  const router = useRouter();
  const [createdTaskId, setCreatedTaskId] = useState<string | null>(null);
  const [error, setError] = useState<keyof typeof entityTaskErrors | null>(null);
  const [pending, startTransition] = useTransition();
  const inFlight = useRef(false);
  const operationId = useRef<string | null>(null);
  const taskLink = useRef<HTMLAnchorElement>(null);
  const taskId = createdTaskId ?? link?.taskId;

  useEffect(() => {
    if (createdTaskId) taskLink.current?.focus();
  }, [createdTaskId]);

  function convert() {
    if (inFlight.current) return;
    inFlight.current = true;
    operationId.current ??= createOperationId();
    setError(null);
    startTransition(async () => {
      try {
        const response = await fetch(`/api/brands/${brandId}/entity-optimization`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ source, sourceId, operationId: operationId.current }),
        });
        if (response.status === 401) {
          router.push(loginPath(currentPath, "session-required"));
          return;
        }
        const body = await response.json();
        if (!response.ok) {
          const code = body?.error?.code;
          if (code === "OPERATION_CONFLICT") operationId.current = null;
          setError(typeof code === "string" && Object.hasOwn(entityTaskErrors, code)
            ? code as keyof typeof entityTaskErrors : "SERVICE_UNAVAILABLE");
          return;
        }
        const result = entityTaskResultSchema.parse(body);
        setCreatedTaskId(result.taskId);
      } catch {
        setError("SERVICE_UNAVAILABLE");
      } finally {
        inFlight.current = false;
      }
    });
  }

  if (!canConvert && !taskId) return null;
  return (
    <div className="min-w-0 space-y-2">
      <div className="flex flex-wrap gap-2">
        {taskId ? (
          <>
            <Button asChild variant="outline" size="sm" className={actionClass}>
              <Link ref={taskLink} href={optimizationDetailHref(taskId)} prefetch={false}>{messages.openTask}</Link>
            </Button>
            <Button asChild variant="ghost" size="sm" className={actionClass}>
              <Link href={optimizationListHref(brandId)} prefetch={false}>{messages.openWorkspace}</Link>
            </Button>
          </>
        ) : null}
        {canConvert && !createdTaskId && !link?.open ? (
          <Button type="button" variant="outline" size="sm" className={actionClass} aria-disabled={pending} onClick={convert}>
            {pending ? messages.converting : messages.convert}
          </Button>
        ) : null}
      </div>
      {error ? <p role="alert" className="text-sm text-destructive">{messages[error]}</p> : null}
    </div>
  );
}
