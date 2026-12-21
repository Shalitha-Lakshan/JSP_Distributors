import { useEffect, useMemo, useState } from "react";
import api from "../api/client";
import ForceEndTripModal from "../components/ForceEndTripModal";
import {
  CUSTOM_ROUTE_OPTION,
  CUSTOM_ROUTE_VALUE,
  OFFICIAL_DELIVERY_ROUTES,
  isOfficialRoute
} from "../constants/routes";

const formatCurrency = (value) => `Rs. ${Number(value || 0).toLocaleString("en-LK")}`;

const formatDateTime = (value) => {
  if (!value) return "-";
  return new Date(value).toLocaleString("en-LK", {
    dateStyle: "medium",
    timeStyle: "short"
  });
};

/* ─── Inline SVGs for consistent premium visuals ────────────────────── */
const SVGIcons = {
  route: (
    <svg className="w-5 h-5 text-indigo-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M9 20l-5.447-2.724A1 1 0 013 16.382V5.618a1 1 0 011.447-.894L9 7m0 13l6-3m-6 3V7m6 10l4.553 2.276A1 1 0 0021 18.382V7.618a1 1 0 00-.553-.894L15 4m0 13V4m0 0L9 7" />
    </svg>
  ),
  cash: (
    <svg className="w-5 h-5 text-leaf" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M17 9V7a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2m2 4h10a2 2 0 002-2v-6a2 2 0 00-2-2H9a2 2 0 00-2 2v6a2 2 0 002 2zm7-5a2 2 0 11-4 0 2 2 0 014 0z" />
    </svg>
  ),
  cheque: (
    <svg className="w-5 h-5 text-indigo-600" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M3 10h18M7 15h1m4 0h1m-7 4h12a3 3 0 003-3V8a3 3 0 00-3-3H6a3 3 0 00-3 3v8a3 3 0 003 3z" />
    </svg>
  ),
  check: (
    <svg className="w-4 h-4 text-leaf" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
    </svg>
  ),
  warning: (
    <svg className="w-4 h-4 text-clay" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
    </svg>
  ),
  expenses: (
    <svg className="w-5 h-5 text-clay" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M12 16v1" />
    </svg>
  ),
  audit: (
    <svg className="w-12 h-12 text-ink/30" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
    </svg>
  )
};

const TripManagementPage = () => {
  const role = useMemo(() => localStorage.getItem("role") || "rep", []);
  const isManagerOrAdmin = role === "manager" || role === "admin";

  const [activeTrip, setActiveTrip] = useState(null);
  const [tripsList, setTripsList] = useState([]);
  const [selectedTrip, setSelectedTrip] = useState(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  // Form states
  const [selectedRoute, setSelectedRoute] = useState(OFFICIAL_DELIVERY_ROUTES[0].value);
  const [customRouteInput, setCustomRouteInput] = useState("");
  const [routeFilter, setRouteFilter] = useState("all");
  const [actualCash, setActualCash] = useState("");
  const [actualCheque, setActualCheque] = useState("");
  const [auditRemarks, setAuditRemarks] = useState("");
  const [auditNotes, setAuditNotes] = useState("");
  const [endingTrip, setEndingTrip] = useState(false);
  const [forceEndTarget, setForceEndTarget] = useState(null);

  const authHeader = useMemo(() => {
    const token = localStorage.getItem("token");
    return { Authorization: `Bearer ${token}` };
  }, []);

  const loadData = async () => {
    setLoading(true);
    setError("");
    try {
      if (isManagerOrAdmin) {
        const res = await api.get("/api/trips", { headers: authHeader });
        setTripsList(res.data || []);
      } else {
        const [activeRes, historyRes] = await Promise.all([
          api.get("/api/trips/active", { headers: authHeader }),
          api.get("/api/trips", { headers: authHeader })
        ]);
        setActiveTrip(activeRes.data || null);
        setTripsList(historyRes.data || []);
      }
    } catch (err) {
      setError(err.response?.data?.message || "Failed to load trip data");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [isManagerOrAdmin]);

  const isCustomRouteSelected = selectedRoute === CUSTOM_ROUTE_VALUE;
  const resolvedStartRoute = isCustomRouteSelected ? customRouteInput.trim() : selectedRoute;

  const filteredTripsList = useMemo(() => {
    if (routeFilter === "all") return tripsList;
    if (routeFilter === CUSTOM_ROUTE_VALUE) {
      return tripsList.filter((trip) => Boolean(trip.route) && !isOfficialRoute(trip.route));
    }
    return tripsList.filter((trip) => (trip.route || "").trim() === routeFilter);
  }, [tripsList, routeFilter]);

  const handleStartTrip = async (e) => {
    e.preventDefault();
    if (!resolvedStartRoute) {
      setError("Please enter a custom route name to start your trip.");
      return;
    }

    setSubmitting(true);
    setError("");
    setSuccess("");
    try {
      const { data } = await api.post(
        "/api/trips/start",
        { route: resolvedStartRoute },
        { headers: authHeader }
      );
      setActiveTrip(data);
      setSuccess(`Trip Session ${data.tripNo} started successfully!`);
      setSelectedRoute(OFFICIAL_DELIVERY_ROUTES[0].value);
      setCustomRouteInput("");
      await loadData();
    } catch (err) {
      setError(err.response?.data?.message || "Failed to start trip session");
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmitAudit = async (e) => {
    e.preventDefault();
    const expectedCashGross = Number(activeTrip?.expectedCollections?.cash || 0);
    const totalTripExpenses = (activeTrip?.expenses || []).reduce(
      (sum, exp) => sum + Number(exp.amount || 0),
      0
    );
    const expectedCashNet = Math.max(0, expectedCashGross - totalTripExpenses);
    const cashVariance = Number(actualCash || 0) - expectedCashNet;

    if (cashVariance <= -1000 && !auditRemarks.trim()) {
      setError(
        "Explanation remarks are required for cash shortages of Rs. 1,000 or more (රු. 1,000 හෝ ඊට වැඩි මුදල් අඩුවීමක් සඳහා හේතුව සඳහන් කරන්න)."
      );
      return;
    }

    setSubmitting(true);
    setError("");
    setSuccess("");
    try {
      const payload = {
        actualCollections: {
          cash: Number(actualCash || 0),
          cheque: Number(actualCheque || 0)
        },
        remarks: auditRemarks.trim() || undefined
      };
      await api.post("/api/trips/submit-audit", payload, { headers: authHeader });
      setSuccess("Trip session submitted to manager for audit.");
      setActualCash("");
      setActualCheque("");
      setAuditRemarks("");
      setEndingTrip(false);
      setActiveTrip(null);
      await loadData();
    } catch (err) {
      setError(err.response?.data?.message || "Failed to submit trip for audit");
    } finally {
      setSubmitting(false);
    }
  };

  const handleApproveTrip = async () => {
    if (!selectedTrip) return;
    setSubmitting(true);
    setError("");
    setSuccess("");
    try {
      const { data } = await api.post(
        `/api/trips/${selectedTrip._id}/approve`,
        { auditNotes },
        { headers: authHeader }
      );
      setSuccess(`Trip Session ${data.tripNo} successfully audited and closed.`);
      setAuditNotes("");
      setSelectedTrip(null);
      await loadData();
    } catch (err) {
      setError(err.response?.data?.message || "Failed to approve trip audit");
    } finally {
      setSubmitting(false);
    }
  };

  const handleViewDetails = async (tripId) => {
    setLoading(true);
    setError("");
    try {
      const { data } = await api.get(`/api/trips/${tripId}`, { headers: authHeader });
      setSelectedTrip(data);
      setAuditNotes(data.auditNotes || "");
    } catch (err) {
      setError(err.response?.data?.message || "Failed to get trip details");
    } finally {
      setLoading(false);
    }
  };

  const handleForceEndSuccess = async (updatedTrip) => {
    setError("");
    setSuccess(
      `Trip Session ${updatedTrip.tripNo} was force-ended and moved to Pending Audit. You can now review variances and approve it.`
    );
    await loadData();
    await handleViewDetails(updatedTrip._id);
  };

  return (
    <section className="space-y-6">
      {/* Header Panel */}
      <div className="rounded-2xl bg-white/90 dark:bg-slate-800/90 p-6 shadow border-l-4 border-ink dark:border-clay">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-ink dark:text-slate-100">
              Trip Sessions{" "}
              <span className="text-base font-semibold text-slate-600 dark:text-slate-300">
                (ගමන් වාර සහ මුදල් පරීක්ෂාව)
              </span>
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-300 mt-1">
              {isManagerOrAdmin
                ? "Reconcile rep collections, review trip route audits, and verify cash & cheque closures."
                : "Manage active route bookings, log field collections, and submit counts for audit."}
            </p>
          </div>
          {activeTrip && (
            <div className="rounded-xl bg-leaf/10 border border-leaf/25 p-3 flex items-center gap-3">
              <div className="p-2 bg-leaf/15 rounded-lg shrink-0">
                {SVGIcons.route}
              </div>
              <div>
                <div className="text-xs font-bold text-leaf uppercase tracking-wider">Active Trip</div>
                <div className="text-sm font-bold text-ink dark:text-slate-100 leading-tight">{activeTrip.tripNo}</div>
                <div className="text-xs text-slate-600 dark:text-slate-300 truncate max-w-[180px]">{activeTrip.route}</div>
              </div>
            </div>
          )}
        </div>
      </div>

      {error && (
        <div className="rounded-2xl border border-clay/30 bg-clay/5 px-4 py-3 text-sm text-clay font-medium animate-pulse">
          {error}
        </div>
      )}
      {success && (
        <div className="rounded-2xl border border-leaf/30 bg-leaf/5 px-4 py-3 text-sm text-leaf font-medium">
          {success}
        </div>
      )}

      {loading ? (
        <div className="rounded-2xl bg-white/80 p-6 text-sm text-ink/60 shadow flex items-center justify-center gap-2">
          <div className="h-4 w-4 border-2 border-ink border-t-transparent rounded-full animate-spin"></div>
          Loading trip session details...
        </div>
      ) : (
        <div className="grid gap-6 lg:grid-cols-[1.35fr_0.65fr]">
          
          {/* Main Left Column (Active Trip / Selected Audit) */}
          <div className="space-y-6">
            {!isManagerOrAdmin && !selectedTrip && (
              <>
                {/* Rep Mode - Start Trip Panel */}
                {!activeTrip && (
                  <div className="rounded-2xl bg-white/90 p-6 shadow space-y-4 border border-slatewash/40">
                    <div className="flex items-center gap-2 border-b border-slatewash pb-3">
                      <span className="p-1.5 bg-indigo-50 rounded-lg">{SVGIcons.route}</span>
                      <h2 className="text-lg font-bold text-ink">Start Route Trip</h2>
                    </div>
                    <form onSubmit={handleStartTrip} className="space-y-4">
                      <div>
                        <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 uppercase tracking-wider">
                          Select Delivery Route (බෙදාහැරීමේ මාර්ගය තෝරන්න)
                        </label>
                        <div className="mt-2 grid gap-2 sm:grid-cols-2">
                          {[...OFFICIAL_DELIVERY_ROUTES, CUSTOM_ROUTE_OPTION].map((option) => {
                            const isSelected = selectedRoute === option.value;
                            const isCustom = option.value === CUSTOM_ROUTE_VALUE;
                            return (
                              <button
                                key={option.id}
                                type="button"
                                disabled={submitting}
                                onClick={() => {
                                  setSelectedRoute(option.value);
                                  setError("");
                                }}
                                className={`text-left rounded-xl border px-3.5 py-2.5 transition ${
                                  isCustom ? "sm:col-span-2 border-dashed" : ""
                                } ${
                                  isSelected
                                    ? "border-leaf bg-leaf/10 text-ink shadow-xs"
                                    : "border-slatewash bg-white hover:bg-slate-50 text-ink/80"
                                }`}
                              >
                                <div className={`text-sm font-bold ${isSelected ? "text-leaf" : "text-ink"}`}>
                                  {option.english}
                                </div>
                                <div className="text-xs text-slate-600 mt-0.5">{option.sinhala}</div>
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      {isCustomRouteSelected && (
                        <div>
                          <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 uppercase tracking-wider">
                            Custom Route Name (වෙනත් මාර්ගයේ නම) *
                          </label>
                          <input
                            className="mt-1.5 w-full rounded-lg border border-slatewash px-3 py-3 text-sm focus:outline-none focus:ring-2 focus:ring-ink/10 focus:border-ink transition"
                            placeholder="Enter custom route name..."
                            value={customRouteInput}
                            onChange={(e) => setCustomRouteInput(e.target.value)}
                            disabled={submitting}
                            required
                          />
                        </div>
                      )}

                      <button
                        type="submit"
                        disabled={submitting || (isCustomRouteSelected && !customRouteInput.trim())}
                        className="w-full rounded-lg bg-ink py-3 text-sm font-semibold text-sand hover:bg-ink/90 transition disabled:opacity-60 shadow-sm"
                      >
                        {submitting ? "Starting Trip..." : "Start Trip Session"}
                      </button>
                    </form>
                  </div>
                )}

                {/* Rep Mode - Active Trip Stats & Action */}
                {activeTrip && (
                  <div className="rounded-2xl bg-white/90 p-6 shadow space-y-6 border border-slatewash/40">
                    <div className="flex items-center justify-between border-b border-slatewash pb-4">
                      <div>
                        <h2 className="text-lg font-bold text-ink">Active Session Details</h2>
                        <p className="text-xs text-ink/50 mt-0.5">Started at {formatDateTime(activeTrip.startTime)}</p>
                      </div>
                      {!endingTrip ? (
                        <button
                          onClick={() => {
                            setActualCash(activeTrip.expectedCollections?.cash || "");
                            setActualCheque(activeTrip.expectedCollections?.cheque || "");
                            setEndingTrip(true);
                          }}
                          className="rounded-lg bg-clay px-4 py-2.5 text-xs font-bold text-sand hover:bg-clay/90 transition shadow-sm"
                        >
                          End Trip Session
                        </button>
                      ) : (
                        <button
                          onClick={() => setEndingTrip(false)}
                          className="rounded-lg border border-slatewash px-4 py-2.5 text-xs font-bold text-ink/70 hover:bg-slatewash transition"
                        >
                          Cancel
                        </button>
                      )}
                    </div>

                    {!endingTrip ? (
                      <div className="grid gap-4 sm:grid-cols-2">
                        {/* Expected Cash */}
                        <div className="rounded-xl border border-slatewash/60 bg-slatewash/20 p-4 border-l-4 border-leaf flex items-center justify-between">
                          <div>
                            <span className="text-xs font-bold text-slate-700 dark:text-slate-200 uppercase tracking-wider block">Expected Cash</span>
                            <span className="text-2xl font-extrabold text-ink dark:text-slate-100 block mt-1 whitespace-nowrap">
                              {formatCurrency(activeTrip.expectedCollections?.cash)}
                            </span>
                          </div>
                          <div className="p-2.5 bg-leaf/10 rounded-lg shrink-0">
                            {SVGIcons.cash}
                          </div>
                        </div>
                        {/* Expected Cheque */}
                        <div className="rounded-xl border border-slatewash/60 bg-slatewash/20 p-4 border-l-4 border-indigo-500 flex items-center justify-between">
                          <div>
                            <span className="text-xs font-bold text-slate-700 dark:text-slate-200 uppercase tracking-wider block">Expected Cheque</span>
                            <span className="text-2xl font-extrabold text-ink dark:text-slate-100 block mt-1 whitespace-nowrap">
                              {formatCurrency(activeTrip.expectedCollections?.cheque)}
                            </span>
                          </div>
                          <div className="p-2.5 bg-indigo-50 rounded-lg shrink-0">
                            {SVGIcons.cheque}
                          </div>
                        </div>
                      </div>
                    ) : (
                      <form onSubmit={handleSubmitAudit} className="space-y-4 rounded-xl border border-slatewash p-4 bg-slatewash/10">
                        <h3 className="text-sm font-bold text-ink uppercase tracking-wider">Declare Physical Collections</h3>
                        <div className="grid gap-4 sm:grid-cols-2">
                          <div>
                            <label className="block text-xs font-bold text-ink/50 uppercase">Physical Cash Count (Rs.)</label>
                            <input
                              type="number"
                              className="mt-1.5 w-full rounded-lg border border-slatewash px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ink/10 focus:border-ink transition"
                              value={actualCash}
                              onChange={(e) => setActualCash(e.target.value)}
                              disabled={submitting}
                              required
                            />
                          </div>
                          <div>
                            <label className="block text-xs font-bold text-ink/50 uppercase">Physical Cheque Count (Rs.)</label>
                            <input
                              type="number"
                              className="mt-1.5 w-full rounded-lg border border-slatewash px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ink/10 focus:border-ink transition"
                              value={actualCheque}
                              onChange={(e) => setActualCheque(e.target.value)}
                              disabled={submitting}
                              required
                            />
                          </div>
                        </div>
                        {(() => {
                          const expCashGross = Number(activeTrip?.expectedCollections?.cash || 0);
                          const expTotal = (activeTrip?.expenses || []).reduce(
                            (sum, exp) => sum + Number(exp.amount || 0),
                            0
                          );
                          const expCashNet = Math.max(0, expCashGross - expTotal);
                          const variance = Number(actualCash || 0) - expCashNet;
                          const requiresRemarks = variance <= -1000;
                          return (
                            <div>
                              <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 uppercase">
                                Remarks / Shortage Explanation (වෙනස සඳහා හේතුව){" "}
                                {requiresRemarks ? (
                                  <span className="text-red-600">* Required for shortage ≥ Rs. 1,000</span>
                                ) : (
                                  <span className="font-normal text-slate-500">(Optional)</span>
                                )}
                              </label>
                              <textarea
                                rows={2}
                                className={`mt-1.5 w-full rounded-lg border px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ink/10 transition ${
                                  requiresRemarks
                                    ? "border-red-400 bg-red-50/40 focus:border-red-600"
                                    : "border-slatewash focus:border-ink"
                                }`}
                                placeholder="Explain any cash variance, pending shop issue, or closing note..."
                                value={auditRemarks}
                                onChange={(e) => setAuditRemarks(e.target.value)}
                                disabled={submitting}
                                required={requiresRemarks}
                              />
                            </div>
                          );
                        })()}
                        <button
                          type="submit"
                          disabled={submitting}
                          className="w-full rounded-lg bg-clay py-3 text-sm font-semibold text-sand hover:bg-clay/90 transition disabled:opacity-60 shadow-sm mt-2"
                        >
                          {submitting ? "Submitting..." : "Submit to Manager for Audit"}
                        </button>
                      </form>
                    )}

                    {/* Booked Orders in this Session */}
                    <div className="space-y-3">
                      <h3 className="text-sm font-bold text-ink uppercase tracking-wider">Booked Orders ({activeTrip.ordersBooked?.length || 0})</h3>
                      <div className="overflow-x-auto rounded-xl border border-slatewash">
                        <table className="w-full border-collapse text-left text-sm">
                          <thead>
                            <tr className="bg-slate-100/90 dark:bg-slate-700/60 text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200 border-b border-slatewash dark:border-slate-700">
                              <th className="px-4 py-3">Order No</th>
                              <th className="px-4 py-3">Customer</th>
                              <th className="px-4 py-3">Total</th>
                              <th className="px-4 py-3">Status</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slatewash">
                            {(activeTrip.ordersBooked || []).map((order) => (
                              <tr key={order._id} className="hover:bg-slatewash/20 transition-colors">
                                <td className="px-4 py-3 font-semibold text-ink">{order.orderNo}</td>
                                <td className="px-4 py-3 text-ink/80">{order.customer?.name || "Walk-in"}</td>
                                <td className="px-4 py-3 font-bold text-ink">{formatCurrency(order.netTotal)}</td>
                                <td className="px-4 py-3">
                                  <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-semibold
                                    ${order.orderStatus === "delivered" ? "bg-leaf/10 text-leaf" : "bg-clay/10 text-clay"}`}>
                                    {order.orderStatus}
                                  </span>
                                </td>
                              </tr>
                            ))}
                            {!activeTrip.ordersBooked?.length && (
                              <tr>
                                <td colSpan="4" className="px-4 py-8 text-center text-ink/40">
                                  No orders booked in this session yet.
                                </td>
                              </tr>
                            )}
                          </tbody>
                        </table>
                      </div>
                    </div>

                    {/* Payments Collected in this Session */}
                    <div className="space-y-3">
                      <h3 className="text-sm font-bold text-ink uppercase tracking-wider">Payments Collected ({activeTrip.paymentsCollected?.length || 0})</h3>
                      <div className="overflow-x-auto rounded-xl border border-slatewash">
                        <table className="w-full border-collapse text-left text-sm">
                          <thead>
                            <tr className="bg-slate-100/90 dark:bg-slate-700/60 text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200 border-b border-slatewash dark:border-slate-700">
                              <th className="px-4 py-3">Receipt No</th>
                              <th className="px-4 py-3">Customer</th>
                              <th className="px-4 py-3">Method</th>
                              <th className="px-4 py-3">Amount</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slatewash">
                            {(activeTrip.paymentsCollected || []).map((pay) => (
                              <tr key={pay._id} className="hover:bg-slatewash/20 transition-colors">
                                <td className="px-4 py-3 font-semibold text-ink">{pay.paymentNo}</td>
                                <td className="px-4 py-3 text-ink/80">{pay.customer?.name}</td>
                                <td className="px-4 py-3 uppercase text-xs font-bold text-ink/50">{pay.paymentMethod}</td>
                                <td className="px-4 py-3 font-bold text-leaf">{formatCurrency(pay.amount)}</td>
                              </tr>
                            ))}
                            {!activeTrip.paymentsCollected?.length && (
                              <tr>
                                <td colSpan="4" className="px-4 py-8 text-center text-ink/40">
                                  No payments collected in this session yet.
                                </td>
                              </tr>
                            )}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </div>
                )}
              </>
            )}

            {/* Read-Only Details Panel for Rep OR Auditing Panel for Manager */}
            {selectedTrip && (
              <div className="rounded-2xl bg-white/95 dark:bg-slate-800/95 p-6 shadow space-y-6 border border-slatewash/60 dark:border-slate-700">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slatewash dark:border-slate-700 pb-4">
                  <div>
                    <h2 className="text-lg font-extrabold text-ink dark:text-slate-100">
                      Trip Details: {selectedTrip.tripNo}
                    </h2>
                    <p className="text-xs font-medium text-slate-600 dark:text-slate-300 mt-1">
                      Rep:{" "}
                      <span className="font-bold text-slate-900 dark:text-white">
                        {selectedTrip.rep?.name || "-"}
                      </span>{" "}
                      | Route:{" "}
                      <span className="font-bold text-slate-900 dark:text-white">
                        {selectedTrip.route || "-"}
                      </span>
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    {isManagerOrAdmin && selectedTrip.status === "active" && (
                      <button
                        type="button"
                        onClick={() => setForceEndTarget(selectedTrip)}
                        className="rounded-lg bg-red-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-red-700 transition shadow-sm whitespace-nowrap"
                      >
                        Force End Trip
                      </button>
                    )}
                    <button
                      onClick={() => setSelectedTrip(null)}
                      className="rounded-lg border border-slatewash dark:border-slate-600 px-4 py-2 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slatewash dark:hover:bg-slate-700 transition whitespace-nowrap"
                    >
                      Close
                    </button>
                  </div>
                </div>

                {/* Force-Ended Metadata Notice */}
                {selectedTrip.forceEndedAt && (
                  <div className="rounded-xl border border-red-200 dark:border-red-800 bg-red-50/80 dark:bg-red-900/20 p-4 text-xs space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-bold uppercase tracking-wider text-xs text-red-700 dark:text-red-300">
                        Force-Ended by Manager / Admin
                      </span>
                      <span className="text-xs font-medium text-red-700/90 dark:text-red-300">
                        {selectedTrip.forceEndedBy?.name ? `By ${selectedTrip.forceEndedBy.name} · ` : ""}
                        {formatDateTime(selectedTrip.forceEndedAt)}
                      </span>
                    </div>
                    {selectedTrip.forceEndReason && (
                      <div className="text-ink dark:text-slate-100 font-semibold text-sm">
                        &ldquo;{selectedTrip.forceEndReason}&rdquo;
                      </div>
                    )}
                  </div>
                )}

                <div className="space-y-3">
                  <div>
                    <h3 className="text-sm font-extrabold text-ink dark:text-slate-100 uppercase tracking-wider">
                      Cash &amp; Cheque Reconciliation
                    </h3>
                    <p className="text-xs font-medium text-slate-600 dark:text-slate-300 mt-0.5">
                      මුදල් සහ චෙක්පත් සැසඳීම — Compare system expected amounts with physical handover counts.
                    </p>
                  </div>

                  <div className="overflow-x-auto rounded-xl border border-slatewash dark:border-slate-700">
                    <table className="w-full border-collapse text-left text-sm">
                      <thead>
                        <tr className="bg-slate-100/90 dark:bg-slate-700/60 border-b border-slatewash dark:border-slate-700">
                          <th className="px-4 py-3 text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                            Category
                          </th>
                          <th className="px-4 py-3 text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                            <div>Expected (System)</div>
                            <div className="text-[11px] font-medium normal-case text-slate-600 dark:text-slate-300">
                              පද්ධතියට අනුව
                            </div>
                          </th>
                          <th className="px-4 py-3 text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                            <div>Actual (Declared)</div>
                            <div className="text-[11px] font-medium normal-case text-slate-600 dark:text-slate-300">
                              ලැබුණු සැබෑ මුදල
                            </div>
                          </th>
                          <th className="px-4 py-3 text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                            <div>Variance</div>
                            <div className="text-[11px] font-medium normal-case text-slate-600 dark:text-slate-300">
                              වෙනස
                            </div>
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slatewash dark:divide-slate-700">
                        {/* Cash Row */}
                        <tr className="hover:bg-slatewash/20 dark:hover:bg-slate-700/30 transition-colors">
                          <td className="px-4 py-3.5 font-bold text-ink dark:text-slate-100 whitespace-nowrap">
                            <div className="flex items-center gap-2">
                              {SVGIcons.cash} <span>Cash</span>
                            </div>
                          </td>
                          <td className="px-4 py-3.5 font-semibold text-ink dark:text-slate-100 whitespace-nowrap">
                            {formatCurrency(selectedTrip.expectedCollections?.cash)}
                          </td>
                          <td className="px-4 py-3.5 font-semibold text-ink dark:text-slate-100 whitespace-nowrap">
                            {selectedTrip.status === "active"
                              ? "-"
                              : formatCurrency(selectedTrip.actualCollections?.cash)}
                          </td>
                          <td className="px-4 py-3.5 whitespace-nowrap">
                            {selectedTrip.status === "active" ? (
                              <span className="text-slate-500 dark:text-slate-400">-</span>
                            ) : (
                              <div className="flex items-center gap-1.5 font-bold">
                                {Number(selectedTrip.varianceCollections?.cash || 0) === 0 ? (
                                  <>
                                    <span className="p-0.5 bg-leaf/10 rounded-full">{SVGIcons.check}</span>
                                    <span className="text-leaf">0.00</span>
                                  </>
                                ) : (
                                  <>
                                    <span className="p-0.5 bg-clay/10 rounded-full">{SVGIcons.warning}</span>
                                    <span
                                      className={
                                        Number(selectedTrip.varianceCollections?.cash || 0) < 0
                                          ? "text-clay"
                                          : "text-leaf"
                                      }
                                    >
                                      {formatCurrency(selectedTrip.varianceCollections?.cash)}
                                    </span>
                                  </>
                                )}
                              </div>
                            )}
                          </td>
                        </tr>
                        {/* Cheque Row */}
                        <tr className="hover:bg-slatewash/20 dark:hover:bg-slate-700/30 transition-colors">
                          <td className="px-4 py-3.5 font-bold text-ink dark:text-slate-100 whitespace-nowrap">
                            <div className="flex items-center gap-2">
                              {SVGIcons.cheque} <span>Cheque</span>
                            </div>
                          </td>
                          <td className="px-4 py-3.5 font-semibold text-ink dark:text-slate-100 whitespace-nowrap">
                            {formatCurrency(selectedTrip.expectedCollections?.cheque)}
                          </td>
                          <td className="px-4 py-3.5 font-semibold text-ink dark:text-slate-100 whitespace-nowrap">
                            {selectedTrip.status === "active"
                              ? "-"
                              : formatCurrency(selectedTrip.actualCollections?.cheque)}
                          </td>
                          <td className="px-4 py-3.5 whitespace-nowrap">
                            {selectedTrip.status === "active" ? (
                              <span className="text-slate-500 dark:text-slate-400">-</span>
                            ) : (
                              <div className="flex items-center gap-1.5 font-bold">
                                {Number(selectedTrip.varianceCollections?.cheque || 0) === 0 ? (
                                  <>
                                    <span className="p-0.5 bg-leaf/10 rounded-full">{SVGIcons.check}</span>
                                    <span className="text-leaf">0.00</span>
                                  </>
                                ) : (
                                  <>
                                    <span className="p-0.5 bg-clay/10 rounded-full">{SVGIcons.warning}</span>
                                    <span
                                      className={
                                        Number(selectedTrip.varianceCollections?.cheque || 0) < 0
                                          ? "text-clay"
                                          : "text-leaf"
                                      }
                                    >
                                      {formatCurrency(selectedTrip.varianceCollections?.cheque)}
                                    </span>
                                  </>
                                )}
                              </div>
                            )}
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>

                  {/* Policy 1: Sales Rep Shortage Explanation Card */}
                  {selectedTrip.repRemarks && (
                    <div className="rounded-xl border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-900/25 p-4 text-xs space-y-1">
                      <div className="flex items-center gap-1.5 font-bold uppercase tracking-wider text-xs text-amber-800 dark:text-amber-300">
                        {SVGIcons.warning} Sales Representative Handover Explanation
                      </div>
                      <div className="text-ink dark:text-slate-100 font-semibold text-sm">
                        &ldquo;{selectedTrip.repRemarks}&rdquo;
                      </div>
                      {Number(selectedTrip.varianceCollections?.cash || 0) <= -1000 && (
                        <div className="text-xs text-amber-800 dark:text-amber-200 font-medium">
                          * Explanation declared by rep for cash shortage of{" "}
                          {formatCurrency(Math.abs(selectedTrip.varianceCollections?.cash))}.
                        </div>
                      )}
                    </div>
                  )}

                  {/* Policy 2: Unreconciled Excess Cash Notice */}
                  {Number(selectedTrip.varianceCollections?.cash || 0) > 0 && (
                    <div className="rounded-xl border border-blue-200 dark:border-blue-800 bg-blue-50/80 dark:bg-blue-900/25 p-4 text-xs space-y-1">
                      <div className="flex items-center gap-1.5 font-bold uppercase tracking-wider text-xs text-blue-800 dark:text-blue-200">
                        Unreconciled Cash Excess ({formatCurrency(selectedTrip.varianceCollections?.cash)})
                      </div>
                      <div className="text-blue-950 dark:text-blue-100 font-medium">
                        Status:{" "}
                        {selectedTrip.excessHandling?.status === "reviewed"
                          ? "Reviewed by Manager"
                          : "Pending Manager Physical Verification"}
                        . This positive cash variance has not been automatically credited to any customer ledger or miscellaneous income account.
                      </div>
                    </div>
                  )}
                </div>

                {/* Spacious 2-Column Breakdown Panels (Orders / Payments / Returns / Expenses) */}
                <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
                  {/* 1. Orders Booked */}
                  <div className="rounded-xl border border-slatewash dark:border-slate-700 bg-slate-50/80 dark:bg-slate-900/40 p-3.5 space-y-3">
                    <div className="flex items-center justify-between gap-2 border-b border-slatewash dark:border-slate-700 pb-2">
                      <div>
                        <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                          Orders Booked ({selectedTrip.ordersBooked?.length || 0})
                        </h4>
                        <div className="text-xs text-slate-600 dark:text-slate-300">ඇණවුම්</div>
                      </div>
                    </div>
                    <div className="max-h-[260px] overflow-y-auto space-y-2 pr-0.5">
                      {selectedTrip.ordersBooked?.map((o) => (
                        <div
                          key={o._id}
                          className="flex items-center justify-between gap-3 bg-white dark:bg-slate-800 border border-slatewash dark:border-slate-700 p-3 rounded-xl shadow-xs"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="font-mono text-xs font-bold text-ink dark:text-slate-100 truncate">
                              {o.orderNo}
                            </div>
                            <div className="text-xs text-slate-600 dark:text-slate-300 mt-0.5 truncate">
                              {o.customer?.name || "Walk-in"}
                            </div>
                          </div>
                          <div className="shrink-0 text-right">
                            <div className="text-sm font-extrabold text-ink dark:text-slate-100 whitespace-nowrap">
                              {formatCurrency(o.netTotal)}
                            </div>
                            {o.orderStatus && (
                              <span
                                className={`mt-1 inline-block rounded-full px-2 py-0.5 text-[10px] font-bold uppercase whitespace-nowrap ${
                                  o.orderStatus === "delivered"
                                    ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200"
                                    : o.orderStatus === "cancelled"
                                    ? "bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300"
                                    : "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200"
                                }`}
                              >
                                {o.orderStatus.replace("_", " ")}
                              </span>
                            )}
                          </div>
                        </div>
                      ))}
                      {!selectedTrip.ordersBooked?.length && (
                        <div className="text-center py-8 text-xs font-medium text-slate-500 dark:text-slate-400">
                          No orders booked in this trip.
                        </div>
                      )}
                    </div>
                  </div>

                  {/* 2. Payments Received */}
                  <div className="rounded-xl border border-slatewash dark:border-slate-700 bg-slate-50/80 dark:bg-slate-900/40 p-3.5 space-y-3">
                    <div className="flex items-center justify-between gap-2 border-b border-slatewash dark:border-slate-700 pb-2">
                      <div>
                        <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                          Payments Received ({selectedTrip.paymentsCollected?.length || 0})
                        </h4>
                        <div className="text-xs text-slate-600 dark:text-slate-300">ලැබුණු ගෙවීම්</div>
                      </div>
                    </div>
                    <div className="max-h-[260px] overflow-y-auto space-y-2 pr-0.5">
                      {selectedTrip.paymentsCollected?.map((p) => (
                        <div
                          key={p._id}
                          className="flex items-center justify-between gap-3 bg-white dark:bg-slate-800 border border-slatewash dark:border-slate-700 p-3 rounded-xl shadow-xs"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="font-mono text-xs font-bold text-ink dark:text-slate-100 truncate">
                              {p.paymentNo}
                            </div>
                            <div className="text-xs text-slate-600 dark:text-slate-300 mt-0.5 truncate">
                              {p.customer?.name || "Customer"}{" "}
                              <span className="uppercase font-semibold">({p.paymentMethod})</span>
                            </div>
                          </div>
                          <div className="shrink-0 text-sm font-extrabold text-leaf dark:text-emerald-400 whitespace-nowrap">
                            {formatCurrency(p.amount)}
                          </div>
                        </div>
                      ))}
                      {!selectedTrip.paymentsCollected?.length && (
                        <div className="text-center py-8 text-xs font-medium text-slate-500 dark:text-slate-400">
                          No payments collected in this trip.
                        </div>
                      )}
                    </div>
                  </div>

                  {/* 3. Field Returns */}
                  <div className="rounded-xl border border-slatewash dark:border-slate-700 bg-slate-50/80 dark:bg-slate-900/40 p-3.5 space-y-3">
                    <div className="flex items-center justify-between gap-2 border-b border-slatewash dark:border-slate-700 pb-2">
                      <div>
                        <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                          Field Returns ({(selectedTrip.returns || []).length})
                        </h4>
                        <div className="text-xs text-slate-600 dark:text-slate-300">ආපසු ගත් භාණ්ඩ</div>
                      </div>
                    </div>
                    <div className="max-h-[260px] overflow-y-auto space-y-2 pr-0.5">
                      {(selectedTrip.returns || []).map((ret) => (
                        <div
                          key={ret._id}
                          className="bg-white dark:bg-slate-800 border border-slatewash dark:border-slate-700 p-3 rounded-xl shadow-xs space-y-2"
                        >
                          <div className="flex items-center justify-between gap-3">
                            <div className="min-w-0 flex-1">
                              <div className="font-mono text-xs font-bold text-ink dark:text-slate-100 truncate">
                                Inv: {ret.invoiceNo}
                              </div>
                              <div className="text-xs text-slate-600 dark:text-slate-300 mt-0.5 truncate">
                                {ret.customer?.name || "Customer"}
                              </div>
                            </div>
                            <div className="shrink-0 text-sm font-extrabold text-amber-600 dark:text-amber-400 whitespace-nowrap">
                              {formatCurrency(ret.returnTotal)}
                            </div>
                          </div>
                          <div className="flex items-center justify-between gap-2 pt-2 border-t border-slatewash/70 dark:border-slate-700 text-xs">
                            <span className="font-semibold text-slate-600 dark:text-slate-300 whitespace-nowrap">
                              {(ret.items || []).length} item{(ret.items || []).length === 1 ? "" : "s"}
                            </span>
                            <span
                              className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase tracking-wider whitespace-nowrap shrink-0 ${
                                ret.inspectionStatus === "approved"
                                  ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200"
                                  : ret.inspectionStatus === "rejected"
                                  ? "bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300"
                                  : ret.inspectionStatus === "partially_approved"
                                  ? "bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-200"
                                  : "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200"
                              }`}
                            >
                              {ret.inspectionStatus === "approved"
                                ? "Inspected"
                                : ret.inspectionStatus === "rejected"
                                ? "Rejected"
                                : ret.inspectionStatus === "partially_approved"
                                ? "Partially Approved"
                                : "Pending Inspection"}
                            </span>
                          </div>
                        </div>
                      ))}
                      {!(selectedTrip.returns || []).length && (
                        <div className="text-center py-8 text-xs font-medium text-slate-500 dark:text-slate-400">
                          No returns recorded in this trip.
                        </div>
                      )}
                    </div>
                  </div>

                  {/* 4. Trip Expenses */}
                  <div className="rounded-xl border border-slatewash dark:border-slate-700 bg-slate-50/80 dark:bg-slate-900/40 p-3.5 space-y-3">
                    <div className="flex items-center justify-between gap-2 border-b border-slatewash dark:border-slate-700 pb-2">
                      <div>
                        <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                          Trip Expenses ({(selectedTrip.expenses || []).length})
                        </h4>
                        <div className="text-xs text-slate-600 dark:text-slate-300">ගමන් වියදම්</div>
                      </div>
                    </div>
                    <div className="max-h-[260px] overflow-y-auto space-y-2 pr-0.5">
                      {(selectedTrip.expenses || []).map((exp, idx) => (
                        <div
                          key={idx}
                          className="flex items-center justify-between gap-3 bg-white dark:bg-slate-800 border border-slatewash dark:border-slate-700 p-3 rounded-xl shadow-xs"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="text-xs font-bold text-ink dark:text-slate-100">
                              {exp.reason || exp.category || "Trip Expense"}
                            </div>
                          </div>
                          <div className="shrink-0 text-sm font-extrabold text-clay whitespace-nowrap">
                            {formatCurrency(exp.amount)}
                          </div>
                        </div>
                      ))}
                      {!(selectedTrip.expenses || []).length && (
                        <div className="text-center py-8 text-xs font-medium text-slate-500 dark:text-slate-400">
                          No expenses recorded in this trip.
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {/* Audit Action section */}
                {isManagerOrAdmin && selectedTrip.status === "pending_audit" ? (
                  <div className="space-y-3 pt-4 border-t border-slatewash dark:border-slate-700">
                    <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 uppercase tracking-wider">
                      Audit Notes &amp; Comments (පරීක්ෂණ සටහන්)
                    </label>
                    <textarea
                      rows="3"
                      className="w-full rounded-lg border border-slatewash dark:border-slate-600 bg-white dark:bg-slate-900 p-3 text-sm text-ink dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-ink/10 focus:border-ink transition"
                      placeholder="Add reconciliation comments, variance explanation notes..."
                      value={auditNotes}
                      onChange={(e) => setAuditNotes(e.target.value)}
                      disabled={submitting}
                    />
                    <button
                      onClick={handleApproveTrip}
                      disabled={submitting}
                      className="w-full rounded-xl bg-ink dark:bg-clay py-3.5 text-sm font-bold text-sand dark:text-white hover:opacity-90 transition disabled:opacity-60 shadow-sm"
                    >
                      {submitting ? "Approving & Closing Session..." : "Approve Audit & Close Session"}
                    </button>
                  </div>
                ) : (
                  <div className="rounded-xl border border-slatewash/80 dark:border-slate-700 bg-slatewash/15 dark:bg-slate-900/40 p-4 text-xs space-y-3 text-slate-700 dark:text-slate-200 border-l-4 border-leaf">
                    <div className="flex items-center justify-between border-b border-slatewash dark:border-slate-700 pb-2">
                      <span className="font-bold uppercase tracking-wider text-xs text-slate-700 dark:text-slate-200">
                        Audit Details
                      </span>
                      <span
                        className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider whitespace-nowrap ${
                          selectedTrip.status === "approved"
                            ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200"
                            : "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200"
                        }`}
                      >
                        {selectedTrip.status === "approved" ? "Audited & Closed" : selectedTrip.status}
                      </span>
                    </div>
                    {selectedTrip.auditedBy && (
                      <div>
                        <span className="font-bold text-slate-600 dark:text-slate-300 uppercase text-[11px] tracking-wider block">
                          Audited By
                        </span>
                        <span className="text-sm font-bold text-ink dark:text-slate-100">
                          {selectedTrip.auditedBy.name}
                        </span>
                      </div>
                    )}
                    {selectedTrip.auditedAt && (
                      <div>
                        <span className="font-bold text-slate-600 dark:text-slate-300 uppercase text-[11px] tracking-wider block">
                          Audited At
                        </span>
                        <span className="text-xs font-medium text-slate-700 dark:text-slate-200">
                          {formatDateTime(selectedTrip.auditedAt)}
                        </span>
                      </div>
                    )}
                    {selectedTrip.auditNotes && (
                      <div className="bg-white dark:bg-slate-800 p-3 rounded-lg border border-slatewash dark:border-slate-700 italic text-slate-700 dark:text-slate-200">
                        &ldquo;{selectedTrip.auditNotes}&rdquo;
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Placeholder state for Managers when no trip is selected */}
            {isManagerOrAdmin && !selectedTrip && (
              <div className="rounded-2xl bg-white/70 dark:bg-slate-800/60 border border-dashed border-slatewash dark:border-slate-700 p-12 text-center flex flex-col items-center justify-center space-y-4">
                <div className="p-4 bg-slatewash/50 dark:bg-slate-700/50 rounded-full">
                  {SVGIcons.audit}
                </div>
                <div>
                  <h3 className="text-lg font-bold text-ink dark:text-slate-100">
                    No Trip Session Selected
                  </h3>
                  <p className="text-sm text-slate-600 dark:text-slate-300 max-w-sm mx-auto mt-1">
                    Select an active or pending session from the Trip Audit Log on the right side to review collections and approve closures.
                  </p>
                </div>
              </div>
            )}
          </div>

          {/* Right Column (Sessions History / Trip Audit Log) */}
          <div className="rounded-2xl bg-white/95 dark:bg-slate-800/95 p-5 shadow border border-slatewash/60 dark:border-slate-700 space-y-4 h-fit">
            <div className="border-b border-slatewash dark:border-slate-700 pb-3 space-y-2.5">
              <div>
                <h2 className="text-sm font-extrabold text-slate-700 dark:text-slate-200 uppercase tracking-wider">
                  {isManagerOrAdmin ? "Trip Audit Log" : "My Trip History"}
                </h2>
                <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
                  {isManagerOrAdmin ? "ගමන් වාර ඉතිහාසය — Tap a trip to inspect" : "මගේ ගමන් වාර ඉතිහාසය"}
                </p>
              </div>
              <select
                aria-label="Filter trips by delivery route"
                value={routeFilter}
                onChange={(e) => setRouteFilter(e.target.value)}
                className="w-full rounded-lg border border-slatewash dark:border-slate-600 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-ink/10 focus:border-ink transition"
              >
                <option value="all">All Routes (සියලුම මාර්ග)</option>
                {OFFICIAL_DELIVERY_ROUTES.map((route) => (
                  <option key={route.id} value={route.value}>
                    {route.value}
                  </option>
                ))}
                <option value={CUSTOM_ROUTE_VALUE}>
                  Other / Custom Routes (වෙනත් මාර්ග)
                </option>
              </select>
            </div>
            <div className="space-y-3 max-h-[620px] overflow-y-auto pr-1">
              {filteredTripsList.map((trip) => (
                <div
                  key={trip._id}
                  role="button"
                  tabIndex={0}
                  onClick={() => handleViewDetails(trip._id)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      handleViewDetails(trip._id);
                    }
                  }}
                  className={`w-full cursor-pointer text-left rounded-xl p-4 transition border flex flex-col gap-2.5 group ${
                    selectedTrip?._id === trip._id
                      ? "bg-slatewash/90 dark:bg-slate-700 border-ink dark:border-clay shadow-sm"
                      : "bg-slate-50/90 dark:bg-slate-900/40 border-slatewash dark:border-slate-700 hover:bg-slatewash/50 dark:hover:bg-slate-700/60"
                  }`}
                >
                  <div className="flex items-center justify-between w-full gap-2">
                    <span className="font-mono font-bold text-sm text-ink dark:text-slate-100 group-hover:text-clay transition-colors truncate">
                      {trip.tripNo}
                    </span>
                    <span
                      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider whitespace-nowrap shrink-0 ${
                        trip.status === "approved"
                          ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200"
                          : trip.status === "pending_audit"
                          ? "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200 animate-pulse"
                          : "bg-blue-100 text-blue-800 dark:bg-blue-900/40 dark:text-blue-200"
                      }`}
                    >
                      {trip.status === "pending_audit" ? "Pending Audit" : trip.status}
                    </span>
                  </div>
                  <div className="text-xs space-y-1.5 w-full">
                    <div className="flex items-center gap-1.5">
                      <span className="text-xs text-slate-600 dark:text-slate-300 font-bold shrink-0">
                        Route:
                      </span>
                      <span className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {trip.route}
                      </span>
                    </div>
                    {isManagerOrAdmin && (
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs text-slate-600 dark:text-slate-300 font-bold shrink-0">
                          Rep:
                        </span>
                        <span className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {trip.rep?.name}
                        </span>
                      </div>
                    )}
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-300 pt-2 border-t border-slatewash/70 dark:border-slate-700">
                      <span className="font-medium">Started: {formatDateTime(trip.startTime)}</span>
                      {isManagerOrAdmin && trip.status === "active" && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setForceEndTarget(trip);
                          }}
                          className="rounded-md bg-red-600 px-2.5 py-1 text-xs font-bold text-white hover:bg-red-700 transition shadow-xs shrink-0 whitespace-nowrap"
                        >
                          Force End Trip
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              ))}

              {filteredTripsList.length === 0 && (
                <div className="text-center py-12 text-sm text-slate-500 dark:text-slate-400 italic">
                  {routeFilter === "all"
                    ? "No trip session logs found."
                    : "No trip sessions match the selected delivery route."}
                </div>
              )}
            </div>
          </div>
          
        </div>
      )}

      <ForceEndTripModal
        trip={forceEndTarget}
        onClose={() => setForceEndTarget(null)}
        onSuccess={handleForceEndSuccess}
      />
    </section>
  );
};

export default TripManagementPage;
