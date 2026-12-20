import { DriveHeader } from "./DriveHeader";
import { useEffect, useState } from "react";
import type { Vehicle } from "../vehicles";
import {
  getVehicleAggregates,
  getVehicleExpenseBreakdown,
  reportDownloadUrl,
} from "../vehicle-aggregates";
import type { ExpensePeriod, VehicleAggregates } from "../vehicle-aggregates";
import type { ReminderRule } from "../reminder-rules";
import type { ServiceRecord } from "../service-records";
import type { FuelRecord } from "../fuel-records";
import type { WithSyncStatus } from "../offline/merge";
import { convertDistance } from "../distance";
import type { DistanceUnit } from "../distance";
import { CarIcon } from "../design/icons";
import { t } from "../i18n/strings";
// Statically imported (not its own lazy() chunk) deliberately — it's always rendered right here,
// never independently, and having it resolve as a second, separately-timed dynamic import
// alongside this component under the same Suspense boundary let its own data-fetch effect's
// result get silently dropped on the view's first render in a session (issue #207): Suspense
// discards a whole boundary's in-progress render on ANY child suspending, and re-fetching only
// looked "fixed" once both chunks had already warmed on a later visit, masking the race as
// currency- or data-related. Bundled into this view's own chunk instead, it now always resolves
// atomically with the rest of the view.
import { ExpenseBreakdownPanel } from "./ExpenseBreakdownPanel";

type DashboardViewProps = {
  vehicle: Vehicle | null;
  currencySymbol: string;
  /** Header display preference (specs/047) — independent of vehicle.odometerUnit, which stays the
   * unit the underlying remainingValue is actually expressed in until converted below. */
  distanceUnit: DistanceUnit;
  /** Already fetched (and offline-merged) by App.tsx for the selected vehicle — reused here rather
   * than re-fetched, so selecting a vehicle doesn't fire duplicate requests for the same three
   * entities (perf retrospective). */
  serviceRecords: WithSyncStatus<ServiceRecord>[];
  fuelRecords: WithSyncStatus<FuelRecord>[];
  reminderRules: WithSyncStatus<ReminderRule>[];
};

type RecentEntry = { date: string; title: string; cost: number | null };

type DashboardData = {
  aggregates: VehicleAggregates | null;
  periods: ExpensePeriod[];
};

const chipStyle = {
  font: "500 10.5px var(--font-mono)",
  border: "1px solid var(--line)",
  borderRadius: "var(--radius-sm)",
  padding: "4px 8px",
  color: "var(--dim)",
};

function formatFigure(value: number | null): string {
  return value !== null ? value.toFixed(2) : t("fuelEconomyNotEnoughData");
}

/** Only cost figures get a currency symbol — averageFuelEconomy is a consumption figure, not
 * money (specs/035 research.md). */
function formatCostFigure(value: number | null, symbol: string): string {
  return value !== null ? `${symbol}${value.toFixed(2)}` : t("fuelEconomyNotEnoughData");
}

/** Formats a reminder's server-computed remaining value/unit (specs/043) into due-in text — all
 * wording lives here in strings.ts templates, never a server-formatted sentence (constitution
 * Principle IX). `Math.abs` because the sign is already conveyed by which template is chosen. */
function dueInText(
  rule: ReminderRule,
  vehicleOdometerUnit: DistanceUnit,
  distanceUnit: DistanceUnit,
): string | null {
  if (rule.remainingValue === null || rule.remainingUnit === null) return null;
  const overdue = rule.status === "overdue";
  if (rule.remainingUnit === "days") {
    const value = String(Math.round(Math.abs(rule.remainingValue)));
    return overdue
      ? t("reminderOverdueDaysLabel", { value })
      : t("reminderDueInDaysLabel", { value });
  }
  const converted = convertDistance(rule.remainingValue, vehicleOdometerUnit, distanceUnit);
  const value = String(Math.round(Math.abs(converted)));
  return overdue
    ? t("reminderOverdueDistanceLabel", { value, unit: distanceUnit })
    : t("reminderDueInDistanceLabel", { value, unit: distanceUnit });
}

/** The last 6 calendar months ending at the current one, as "YYYY-MM" keys — display-only, never
 * stored or used for any business decision (specs/037 research.md). */
function lastSixMonthKeys(): string[] {
  const now = new Date();
  const keys: string[] = [];
  for (let i = 5; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    keys.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`);
  }
  return keys;
}

/** Overdue outranks coming-up; on_track/not_enough_data never qualify — same ranking as
 * Garage.tsx's mostUrgentReminder, applied here to a capped list instead of a single value
 * (specs/037 research.md: not worth extracting yet, still simple enough at two call sites). */
function upcomingReminders(rules: ReminderRule[]): ReminderRule[] {
  const rank = (rule: ReminderRule) => rule.status === "overdue" ? 0 : 1;
  return rules
    .filter((rule) => rule.status === "coming_up" || rule.status === "overdue")
    .sort((a, b) => rank(a) - rank(b))
    .slice(0, 5);
}

// Deep-dive into whichever ONE vehicle is currently selected (specs/037) — matches the design
// prototype's actual "Дашборд" screen. Deliberately replaces, not duplicates, the previous
// all-vehicles-overview behavior: Garage's own cards (specs/034) already show each vehicle's
// current odometer and most-urgent-reminder at a glance.
export function DashboardView(
  { vehicle, currencySymbol, distanceUnit, serviceRecords, fuelRecords, reminderRules }:
    DashboardViewProps,
) {
  const [data, setData] = useState<DashboardData | null>(null);
  // Distinct from `data === null`: that's also true for the entire fetch's pending window, which
  // would otherwise render the same zeroed/empty UI a genuinely-empty vehicle gets — a confident
  // "€0.00" / "No spending recorded yet." flashed on every navigation, not just an empty account
  // (issue #248). `loaded` gates which of those two states the render below shows.
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    if (!vehicle) {
      setData(null);
      setLoaded(true);
      return;
    }
    let cancelled = false;
    setLoaded(false);
    Promise.all([
      getVehicleAggregates(vehicle.id, distanceUnit).catch(() => null),
      getVehicleExpenseBreakdown(vehicle.id, "month").catch(() => [] as ExpensePeriod[]),
    ]).then(([aggregates, periods]) => {
      if (cancelled) return;
      setData({ aggregates, periods });
      setLoaded(true);
    });
    return () => {
      cancelled = true;
    };
  }, [vehicle?.id, distanceUnit]);

  const recent: RecentEntry[] = [
    ...serviceRecords.map((r) => ({
      date: r.serviceDate,
      title: r.description,
      cost: r.cost,
    })),
    ...fuelRecords.map((r) => ({
      date: r.fuelDate,
      title: r.station ?? t("fuelRecordsHeading"),
      cost: r.cost as number | null,
    })),
  ]
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
    .slice(0, 5);

  if (!vehicle) {
    return (
      <div
        style={{
          border: "1px dashed var(--line)",
          borderRadius: "var(--radius-lg)",
          padding: 18,
          display: "flex",
          alignItems: "center",
          gap: 14,
          color: "var(--dim)",
        }}
      >
        <div
          style={{
            width: 34,
            height: 34,
            border: "1px solid var(--line)",
            borderRadius: "var(--radius-md)",
            display: "grid",
            placeItems: "center",
            flex: "none",
          }}
        >
          <CarIcon size={18} />
        </div>
        <span style={{ font: "500 12.5px var(--font-ui)" }}>
          {t("selectVehicleForDashboard")}
        </span>
      </div>
    );
  }

  // costPerDistance from the server is always cost-per-1-native-unit (vehicle.odometerUnit) —
  // computeVehicleAggregates never applies the display unit to it (issue #236, unlike the
  // reminder due-in distances above, which do convert). Rescale here: convertDistance(1,
  // displayUnit, nativeUnit) is "how many native units is 1 display unit", so multiplying gives
  // cost-per-1-display-unit.
  const rawCostPerDistance = data?.aggregates?.costPerDistance ?? null;
  const costPerDistance = rawCostPerDistance !== null
    ? rawCostPerDistance * convertDistance(1, distanceUnit, vehicle.odometerUnit)
    : null;

  const periods = data?.periods ?? [];
  // null (not a reduce-over-[]) while the fetch is still pending — formatCostFigure already
  // renders null as "—", never a fabricated "€0.00" for data that just hasn't loaded yet.
  const totals = loaded
    ? periods.reduce(
      (acc, p) => ({
        maintenanceCost: acc.maintenanceCost + p.maintenanceCost,
        fuelCost: acc.fuelCost + p.fuelCost,
        totalCost: acc.totalCost + p.totalCost,
      }),
      { maintenanceCost: 0, fuelCost: 0, totalCost: 0 },
    )
    : null;
  const chartMonths = lastSixMonthKeys().map((period) => {
    const found = periods.find((p) => p.period === period);
    return {
      period,
      maintenanceCost: found?.maintenanceCost ?? 0,
      fuelCost: found?.fuelCost ?? 0,
    };
  });
  const maxMonthTotal = Math.max(
    1,
    ...chartMonths.map((m) => m.maintenanceCost + m.fuelCost),
  );
  const reminders = upcomingReminders(reminderRules);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <DriveHeader
        name={vehicle.name}
        unit={distanceUnit}
        odometer={loaded && data?.aggregates?.currentOdometer != null
          ? Math.round(
            convertDistance(data.aggregates.currentOdometer, vehicle.odometerUnit, distanceUnit),
          )
          : null}
      />
      <div
        className="dashboard-stat-grid"
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(4, minmax(0, 1fr))",
          gap: 12,
        }}
      >
        <div
          className="dashboard-stat-tile"
          style={{
            border: "1px solid var(--line)",
            background: "var(--panel)",
            borderRadius: "var(--radius-lg)",
            padding: 15,
          }}
        >
          <div style={{ font: "400 9.5px var(--font-mono)", color: "var(--dim)" }}>
            {t("expenseTotalLabel")}
          </div>
          <div
            className="dashboard-stat-value"
            style={{ font: "500 22px var(--font-mono)", marginTop: 8 }}
          >
            {formatCostFigure(totals?.totalCost ?? null, currencySymbol)}
          </div>
        </div>
        <div
          className="dashboard-stat-tile"
          style={{
            border: "1px solid var(--line)",
            background: "var(--panel)",
            borderRadius: "var(--radius-lg)",
            padding: 15,
          }}
        >
          <div style={{ font: "400 9.5px var(--font-mono)", color: "var(--dim)" }}>
            {t("expenseFuelLabel")}
          </div>
          <div
            className="dashboard-stat-value"
            style={{ font: "500 22px var(--font-mono)", marginTop: 8 }}
          >
            {formatCostFigure(totals?.fuelCost ?? null, currencySymbol)}
          </div>
        </div>
        <div
          className="dashboard-stat-tile"
          style={{
            border: "1px solid var(--line)",
            background: "var(--panel)",
            borderRadius: "var(--radius-lg)",
            padding: 15,
          }}
        >
          <div style={{ font: "400 9.5px var(--font-mono)", color: "var(--dim)" }}>
            {t("expenseMaintenanceLabel")}
          </div>
          <div
            className="dashboard-stat-value"
            style={{ font: "500 22px var(--font-mono)", marginTop: 8 }}
          >
            {formatCostFigure(totals?.maintenanceCost ?? null, currencySymbol)}
          </div>
        </div>
        <div
          className="dashboard-stat-tile"
          style={{
            border: "1px solid var(--acc)",
            background: "var(--panel)",
            borderRadius: "var(--radius-lg)",
            padding: 15,
          }}
        >
          <div style={{ font: "400 9.5px var(--font-mono)", color: "var(--dim)" }}>
            {t("costPerDistanceLabel")}
          </div>
          <div
            className="dashboard-stat-value"
            style={{ font: "500 22px var(--font-mono)", marginTop: 8, color: "var(--acc)" }}
          >
            {formatCostFigure(costPerDistance, currencySymbol)}
          </div>
        </div>
      </div>

      <h3 className="log-title">{t("sixMonths")}</h3>
      <div
        className="spending-chart"
        style={{
          border: "1px solid var(--line)",
          background: "var(--panel)",
          borderRadius: "var(--radius-lg)",
          padding: 16,
          display: "flex",
          alignItems: loaded ? "flex-end" : "center",
          justifyContent: loaded ? "flex-start" : "center",
          gap: 10,
          height: 160,
        }}
      >
        {!loaded
          ? (
            <span style={{ font: "500 12.5px var(--font-ui)", color: "var(--dim)" }}>
              {t("viewLoadingLabel")}
            </span>
          )
          : chartMonths.map((m) => {
            const total = m.maintenanceCost + m.fuelCost;
            const heightPct = (total / maxMonthTotal) * 100;
            const fuelSharePct = total > 0 ? (m.fuelCost / total) * 100 : 0;
            return (
              <div
                key={m.period}
                style={{
                  flex: 1,
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  gap: 6,
                  height: "100%",
                  justifyContent: "flex-end",
                }}
              >
                <span style={{ font: "400 9.5px var(--font-mono)", color: "var(--dim)" }}>
                  {formatCostFigure(total, currencySymbol)}
                </span>
                <div
                  style={{
                    width: "100%",
                    height: `${heightPct}%`,
                    minHeight: total > 0 ? 3 : 0,
                    display: "flex",
                    flexDirection: "column",
                    justifyContent: "flex-end",
                    background: "var(--panel2)",
                    borderRadius: 3,
                    overflow: "hidden",
                  }}
                >
                  <div
                    style={{ height: `${fuelSharePct}%`, background: "var(--acc)" }}
                  />
                  <div
                    style={{ height: `${100 - fuelSharePct}%`, background: "var(--acc2)" }}
                  />
                </div>
                <span style={{ font: "400 9.5px var(--font-mono)", color: "var(--dim)" }}>
                  {m.period.slice(5)}
                </span>
              </div>
            );
          })}
      </div>

      <div
        className="dashboard-lists"
        style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}
      >
        <div
          style={{
            border: "1px solid var(--line)",
            background: "var(--panel)",
            borderRadius: "var(--radius-lg)",
            padding: "15px 16px",
          }}
        >
          <div style={{ font: "600 12.5px var(--font-ui)", marginBottom: 12 }}>
            {t("upcomingRemindersHeading")}
          </div>
          {reminders.length === 0
            ? (
              <span style={{ font: "400 11.5px var(--font-mono)", color: "var(--dim)" }}>
                {t("noUpcomingReminders")}
              </span>
            )
            : (
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                {reminders.map((rule) => (
                  <div
                    key={rule.id}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 10,
                      font: "400 11.5px var(--font-mono)",
                    }}
                  >
                    <span
                      style={{
                        color: rule.status === "overdue" ? "var(--warn)" : "var(--fg)",
                      }}
                    >
                      {rule.label}
                    </span>
                    <span
                      style={{ flex: 1, borderBottom: "1px dotted var(--line)" }}
                    />
                    <span
                      style={{
                        color: rule.status === "overdue" ? "var(--warn)" : "var(--fg)",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {dueInText(rule, vehicle.odometerUnit, distanceUnit)}
                    </span>
                  </div>
                ))}
              </div>
            )}
        </div>
        <div
          style={{
            border: "1px solid var(--line)",
            background: "var(--panel)",
            borderRadius: "var(--radius-lg)",
            padding: "15px 16px",
          }}
        >
          <div style={{ font: "600 12.5px var(--font-ui)", marginBottom: 12 }}>
            {t("recentActivityHeading")}
          </div>
          {recent.length === 0
            ? (
              <span style={{ font: "400 11.5px var(--font-mono)", color: "var(--dim)" }}>
                {t("noRecentActivityYet")}
              </span>
            )
            : (
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                {recent.map((entry, index) => (
                  <div
                    key={`${entry.date}-${index}`}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 10,
                      font: "400 11.5px var(--font-mono)",
                    }}
                  >
                    <span style={{ color: "var(--dim)", flex: "none" }}>{entry.date}</span>
                    <span
                      style={{
                        overflow: "hidden",
                        whiteSpace: "nowrap",
                        textOverflow: "ellipsis",
                      }}
                    >
                      {entry.title}
                    </span>
                    <span style={{ marginLeft: "auto", whiteSpace: "nowrap" }}>
                      {formatCostFigure(entry.cost, currencySymbol)}
                    </span>
                  </div>
                ))}
              </div>
            )}
        </div>
      </div>

      <div style={{ display: "flex", gap: 7, flexWrap: "wrap" }}>
        <span style={chipStyle}>
          {t("averageFuelEconomyLabel")}:{" "}
          {formatFigure(data?.aggregates?.averageFuelEconomy ?? null)}
        </span>
      </div>

      <div>
        <h2 style={{ font: "600 14px var(--font-ui)", letterSpacing: "-.01em" }}>
          {t("expenseBreakdownHeading")}
        </h2>
        <ExpenseBreakdownPanel vehicleId={vehicle.id} currencySymbol={currencySymbol} />
        <a
          href={reportDownloadUrl(vehicle.id)}
          style={{
            display: "inline-flex",
            alignSelf: "flex-start",
            marginTop: 14,
            background: "transparent",
            border: "1px solid var(--line)",
            borderRadius: "var(--radius-md)",
            padding: "10px 14px",
            color: "var(--fg)",
            font: "600 11.5px var(--font-ui)",
            textDecoration: "none",
          }}
        >
          {t("downloadReportLabel")}
        </a>
      </div>
    </div>
  );
}
