import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import api from "../api/client";

const TodayActionChecklist = ({ showUserApprovals = false, pendingUsersCount = 0, refreshKey = 0 }) => {
  const [counts, setCounts] = useState({
    pendingInspections: 0,
    pendingAuditTrips: 0,
    outOfStock: 0,
    lowStock: 0,
    loaded: false
  });

  useEffect(() => {
    let active = true;
    const load = async () => {
      const token = localStorage.getItem("token");
      if (!token) return;
      const headers = { Authorization: `Bearer ${token}` };

      const [inspRes, tripsRes, replRes] = await Promise.allSettled([
        api.get("/api/returns/pending-inspection", { headers }),
        api.get("/api/trips", { headers, params: { status: "pending_audit" } }),
        api.get("/api/stock/replenishment-summary", { headers })
      ]);

      if (!active) return;

      const pendingInspections =
        inspRes.status === "fulfilled" && Array.isArray(inspRes.value.data)
          ? inspRes.value.data.length
          : 0;

      let pendingAuditTrips = 0;
      if (tripsRes.status === "fulfilled") {
        const raw = tripsRes.value.data;
        const list = Array.isArray(raw) ? raw : Array.isArray(raw?.trips) ? raw.trips : [];
        pendingAuditTrips = list.filter((t) => t.status === "pending_audit").length;
      }

      const outOfStock =
        replRes.status === "fulfilled" ? Number(replRes.value.data?.counts?.outOfStockCount || 0) : 0;
      const lowStock =
        replRes.status === "fulfilled" ? Number(replRes.value.data?.counts?.lowStockCount || 0) : 0;

      setCounts({
        pendingInspections,
        pendingAuditTrips,
        outOfStock,
        lowStock,
        loaded: true
      });
    };

    load();
    return () => {
      active = false;
    };
  }, [refreshKey]);

  const stockAlerts = counts.outOfStock + counts.lowStock;

  const cards = [
    {
      key: "returns",
      title: "Pending Return Inspections",
      si: "පරීක්ෂා කිරීමට ඇති ආපසු ලැබීම්",
      count: counts.pendingInspections,
      detail:
        counts.pendingInspections > 0
          ? `${counts.pendingInspections} slip${counts.pendingInspections === 1 ? "" : "s"} waiting for stock check`
          : "All returns inspected",
      to: "/returns",
      actionLabel: "Inspect Returns →",
      urgent: counts.pendingInspections > 0
    },
    {
      key: "trips",
      title: "Trips Waiting for Audit",
      si: "අනුමැතිය සඳහා රැඳී ඇති ගමන් වාර",
      count: counts.pendingAuditTrips,
      detail:
        counts.pendingAuditTrips > 0
          ? `${counts.pendingAuditTrips} trip${counts.pendingAuditTrips === 1 ? "" : "s"} awaiting approval`
          : "No trips waiting for audit",
      to: "/trips",
      actionLabel: "Audit Trips →",
      urgent: counts.pendingAuditTrips > 0
    },
    {
      key: "stock",
      title: "Out-of-Stock & Low Stock",
      si: "ඉවර වූ සහ අඩු වූ භාණ්ඩ",
      count: stockAlerts,
      detail:
        stockAlerts > 0
          ? `Out of stock: ${counts.outOfStock} • Low stock: ${counts.lowStock}`
          : "Warehouse stock levels healthy",
      to: "/stock/orders",
      actionLabel: "Order Stock (PO) →",
      urgent: counts.outOfStock > 0 || counts.lowStock > 0,
      critical: counts.outOfStock > 0
    }
  ];

  if (showUserApprovals) {
    cards.push({
      key: "users",
      title: "Pending User Approvals",
      si: "අනුමැතිය බලාපොරොත්තු වන පරිශීලකයින්",
      count: pendingUsersCount,
      detail:
        pendingUsersCount > 0
          ? `${pendingUsersCount} staff request${pendingUsersCount === 1 ? "" : "s"} waiting`
          : "No pending registrations",
      to: "/users",
      actionLabel: "Review Users →",
      urgent: pendingUsersCount > 0
    });
  }

  return (
    <div className="rounded-3xl bg-white/95 dark:bg-slate-800/95 p-5 shadow-sm border border-slatewash/60 dark:border-slate-700">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
        <div>
          <h2 className="text-base font-extrabold text-ink dark:text-slate-100">
            Today&apos;s Action Checklist{" "}
            <span className="text-[13px] font-bold text-slate-700 dark:text-slate-200">
              (අද කළ යුතු වැඩ)
            </span>
          </h2>
          <p className="text-xs font-medium text-slate-600 dark:text-slate-300 mt-0.5">
            Tap any highlighted card to jump straight to items needing your attention.
          </p>
        </div>
        {counts.loaded && (
          <span className="rounded-full bg-slate-100 dark:bg-slate-700 border border-slate-200 dark:border-slate-600 px-3 py-1 text-xs font-bold text-slate-700 dark:text-slate-200">
            {cards.filter((c) => c.urgent).length} area(s) need attention
          </span>
        )}
      </div>

      <div className={`grid gap-3.5 sm:grid-cols-2 ${showUserApprovals ? "lg:grid-cols-4" : "lg:grid-cols-3"}`}>
        {cards.map((card) => {
          const cardTone = card.critical
            ? "border-rose-300 dark:border-rose-600 bg-rose-50/85 dark:bg-rose-950/40 hover:border-rose-500 shadow-sm"
            : card.urgent
            ? "border-amber-300 dark:border-amber-600 bg-amber-50/85 dark:bg-amber-950/35 hover:border-amber-500 shadow-sm"
            : "border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/70 hover:border-emerald-400";

          const badgeTone = card.critical
            ? "bg-rose-600 text-white"
            : card.urgent
            ? "bg-amber-500 text-white"
            : "bg-emerald-600 text-white";

          return (
            <Link
              key={card.key}
              to={card.to}
              className={`group rounded-2xl border-2 p-4 transition flex flex-col justify-between gap-3 ${cardTone}`}
            >
              <div className="flex items-start justify-between gap-2.5">
                <div className="min-w-0">
                  <div className="text-sm font-extrabold text-slate-900 dark:text-white leading-snug">
                    {card.title}
                  </div>
                  <div className="text-[13px] font-medium text-slate-700 dark:text-slate-200 mt-1 leading-snug">
                    {card.si}
                  </div>
                </div>
                <span
                  className={`shrink-0 rounded-xl px-2.5 py-1 text-base font-black shadow-xs ${badgeTone}`}
                >
                  {card.count}
                </span>
              </div>

              <div className="flex items-center justify-between gap-2 pt-2.5 border-t border-slate-900/10 dark:border-white/10">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-200 truncate">
                  {card.detail}
                </span>
                <span className="shrink-0 text-xs font-extrabold text-slate-900 dark:text-white group-hover:underline">
                  {card.actionLabel}
                </span>
              </div>
            </Link>
          );
        })}
      </div>
    </div>
  );
};

export default TodayActionChecklist;

