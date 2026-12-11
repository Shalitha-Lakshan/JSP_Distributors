import { useEffect, useState } from "react";
import api from "../api/client";

const formatCurrency = (value) => `Rs. ${Number(value || 0).toLocaleString("en-LK")}`;

const ForceEndTripModal = ({ trip, onClose, onSuccess }) => {
  const [actualCash, setActualCash] = useState("0");
  const [actualCheque, setActualCheque] = useState("0");
  const [reason, setReason] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (trip) {
      setActualCash("0");
      setActualCheque("0");
      setReason("");
      setError("");
    }
  }, [trip?._id]);

  if (!trip) return null;

  const expectedCashGross = Number(trip.expectedCollections?.cash || 0);
  const totalExpenses = (trip.expenses || []).reduce(
    (sum, exp) => sum + (Number(exp.amount) || 0),
    0
  );
  const expectedCashNet = Math.max(0, expectedCashGross - totalExpenses);
  const expectedCheque = Number(trip.expectedCollections?.cheque || 0);

  const handleSubmit = async (e) => {
    e.preventDefault();
    const trimmedReason = reason.trim();
    if (!trimmedReason) {
      setError("Please provide a reason for force-ending this trip.");
      return;
    }

    const parsedCash = actualCash === "" ? 0 : Number(actualCash);
    const parsedCheque = actualCheque === "" ? 0 : Number(actualCheque);

    if (!Number.isFinite(parsedCash) || parsedCash < 0 || !Number.isFinite(parsedCheque) || parsedCheque < 0) {
      setError("Actual cash and cheque values must be valid non-negative numbers.");
      return;
    }

    setSubmitting(true);
    setError("");
    try {
      const token = localStorage.getItem("token");
      const { data } = await api.post(
        `/api/trips/${trip._id}/force-end`,
        {
          reason: trimmedReason,
          actualCash: parsedCash,
          actualCheque: parsedCheque
        },
        {
          headers: { Authorization: `Bearer ${token}` }
        }
      );
      if (onSuccess) {
        await onSuccess(data);
      }
      onClose();
    } catch (err) {
      setError(err.response?.data?.message || "Failed to force-end trip session.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink/60 p-4 backdrop-blur-xs"
      onClick={() => !submitting && onClose()}
    >
      <div
        className="w-full max-w-lg rounded-2xl border border-slatewash bg-white p-6 shadow-2xl space-y-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4 border-b border-slatewash pb-4">
          <div>
            <span className="inline-flex items-center rounded-full bg-red-50 border border-red-200 px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-red-700">
              Manager / Admin Override
            </span>
            <h3 className="mt-1.5 text-lg font-bold text-ink">
              Force End Active Trip{" "}
              <span className="text-[13px] font-semibold text-slate-700 dark:text-slate-200">
                (ගමන් වාරය අවසන් කරන්න)
              </span>
            </h3>
            <p className="text-[13px] text-slate-700 dark:text-slate-200 mt-1 leading-snug">
              Closes <span className="font-bold text-ink">{trip.tripNo}</span> on behalf of{" "}
              <span className="font-semibold text-ink">{trip.rep?.name || "Sales Rep"}</span> ({trip.route}), moves it to the{" "}
              <strong>Pending Audit</strong> queue, and lets the rep start a new trip immediately. No stock or customer balances are erased.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="rounded-lg border border-slatewash px-2.5 py-1 text-xs font-semibold text-ink/60 hover:bg-slatewash hover:text-ink transition disabled:opacity-50"
          >
            ✕
          </button>
        </div>

        {/* System Expected Snapshot */}
        <div className="grid grid-cols-2 gap-3 rounded-xl border border-slatewash bg-slatewash/20 p-3.5 text-xs">
          <div>
            <span className="block text-[10px] font-bold uppercase tracking-wider text-ink/50">
              Expected Net Cash
            </span>
            <span className="mt-0.5 block text-sm font-bold text-ink">
              {formatCurrency(expectedCashNet)}
            </span>
            {totalExpenses > 0 && (
              <span className="block text-[10px] text-ink/50">
                Gross {formatCurrency(expectedCashGross)} − Exp {formatCurrency(totalExpenses)}
              </span>
            )}
          </div>
          <div>
            <span className="block text-[10px] font-bold uppercase tracking-wider text-ink/50">
              Expected Cheques
            </span>
            <span className="mt-0.5 block text-sm font-bold text-ink">
              {formatCurrency(expectedCheque)}
            </span>
          </div>
        </div>

        {error && (
          <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-ink/60 mb-1">
                Actual Cash (Optional)
              </label>
              <input
                type="number"
                min="0"
                step="0.01"
                value={actualCash}
                onChange={(e) => setActualCash(e.target.value)}
                disabled={submitting}
                placeholder="0"
                className="w-full rounded-lg border border-slatewash px-3 py-2 text-sm text-ink focus:border-ink focus:outline-none focus:ring-2 focus:ring-ink/10"
              />
            </div>
            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-ink/60 mb-1">
                Actual Cheque (Optional)
              </label>
              <input
                type="number"
                min="0"
                step="0.01"
                value={actualCheque}
                onChange={(e) => setActualCheque(e.target.value)}
                disabled={submitting}
                placeholder="0"
                className="w-full rounded-lg border border-slatewash px-3 py-2 text-sm text-ink focus:border-ink focus:outline-none focus:ring-2 focus:ring-ink/10"
              />
            </div>
          </div>
          <p className="text-[11px] text-ink/55 -mt-2">
            Leave at 0 if physical cash or cheques haven&apos;t been counted yet — final amounts and variances can be verified before approving the audit.
          </p>

          <div>
            <label className="block text-xs font-bold uppercase tracking-wider text-ink/60 mb-1">
              Reason for Force-Ending Trip <span className="text-red-600">*</span>
            </label>
            <textarea
              rows="3"
              required
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              disabled={submitting}
              placeholder="e.g., Rep phone battery died / forgot to close daily session"
              className="w-full rounded-lg border border-slatewash p-3 text-sm text-ink focus:border-ink focus:outline-none focus:ring-2 focus:ring-ink/10"
            />
          </div>

          <div className="flex items-center justify-end gap-3 pt-2 border-t border-slatewash">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="rounded-lg border border-slatewash px-4 py-2 text-xs font-semibold text-ink/70 hover:bg-slatewash/50 transition disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || !reason.trim()}
              className="rounded-lg bg-red-600 px-5 py-2 text-xs font-bold text-white hover:bg-red-700 transition shadow-sm disabled:opacity-50"
            >
              {submitting ? "Force Ending Trip..." : "Confirm Force End Trip"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export default ForceEndTripModal;

