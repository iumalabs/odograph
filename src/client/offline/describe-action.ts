import { t } from "../i18n/strings";
import type { PendingAction } from "./types";

const ENTITY_LABEL_KEY = {
  vehicle: "entityVehicleLabel",
  serviceAttachment: "attachmentsLabel",
  serviceRecord: "entityServiceRecordLabel",
  fuelRecord: "entityFuelRecordLabel",
  reminderRule: "entityReminderRuleLabel",
  planCard: "entityPlanCardLabel",
} as const;

const ACTION_LABEL_KEY = {
  create: "actionCreateLabel",
  update: "actionUpdateLabel",
  delete: "actionDeleteLabel",
  dismissDuplicate: "actionDismissDuplicateLabel",
  markDone: "actionMarkDoneLabel",
} as const;

/**
 * Include a description when the queued request carries one.
 */
function recognizableField(action: PendingAction): string | null {
  if (
    action.actionType === "delete" || action.actionType === "dismissDuplicate"
  ) {
    return null;
  }
  const body = action.body as Record<string, unknown> | undefined;
  if (!body || typeof body !== "object") return null;

  const candidate = body.description ?? body.fuelDate ?? body.label ?? body.name ?? body.title;
  return typeof candidate === "string" && candidate.length > 0 ? candidate : null;
}

/** Plain-language "what was attempted" for a queued action (FR-002). */
export function describeAction(action: PendingAction): string {
  const entityLabel = t(ENTITY_LABEL_KEY[action.entity]);
  const actionLabel = t(ACTION_LABEL_KEY[action.actionType]);
  const field = recognizableField(action);
  return field
    ? `${actionLabel} ${entityLabel.toLowerCase()} — ${field}`
    : `${actionLabel} ${entityLabel.toLowerCase()}`;
}
