import type { Messages } from "@/lib/i18n/server";
import { taskStatusOptions } from "../optimization/task-labels";
import type { PlanSource } from "./contracts";

export function planSourceLabels(messages: Messages) {
  return {
    taskStatuses: taskStatusOptions(messages.evidenceOverview),
    alerts: {
      coverage_insufficient: messages.qualityAlerts.reasonCoverage,
      citation_field_changed: messages.qualityAlerts.reasonCitation,
      mode_changed: messages.qualityAlerts.reasonMode,
      recommendation_drop: messages.qualityAlerts.reasonTrend,
    },
    maintenance: {
      expired: messages.content.calendarReasonExpired,
      revoked: messages.content.calendarReasonRevoked,
      mismatch: messages.content.calendarReasonMismatch,
      removed: messages.content.calendarReasonRemoved,
    },
  };
}

export function planSourceHref(brandId: string, source: PlanSource) {
  const query = new URLSearchParams({ brandId });
  switch (source.kind) {
    case "optimization":
      return `/dashboard/optimization/${source.id}?${query}`;
    case "qualityAlert":
      return `/dashboard/monitoring/alerts?${query}#alert-${source.id}`;
    case "maintenance":
      query.set("taskId", source.id);
      return `/dashboard/content/calendar?${query}#calendar-tasks`;
  }
}
