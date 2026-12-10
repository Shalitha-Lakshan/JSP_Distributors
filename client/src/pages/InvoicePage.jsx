import { useEffect, useMemo, useState } from "react";
import { useParams } from "react-router-dom";
import api from "../api/client";

const formatCurrency = (value) => `Rs. ${Number(value || 0).toLocaleString("en-LK")}`;
const formatDateTime = (value) =>
  value
    ? new Date(value).toLocaleString("en-LK", { hour: "2-digit", minute: "2-digit" })
    : "-";

const InvoicePage = () => {
  const { invoiceNo } = useParams();
  const [sale, setSale] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [showCancelModal, setShowCancelModal] = useState(false);
  const [cancelReason, setCancelReason] = useState("");
  const [cancelError, setCancelError] = useState("");
  const [cancelling, setCancelling] = useState(false);

  const role = useMemo(() => localStorage.getItem("role") || "rep", []);

  const authHeader = useMemo(() => {
    const token = localStorage.getItem("token");
    return { Authorization: `Bearer ${token}` };
  }, []);

  const loadSale = async () => {
    setLoading(true);
    setError("");
    try {
      const { data } = await api.get(`/api/sales/invoice/${invoiceNo}`, { headers: authHeader });
      setSale(data);
    } catch (err) {
      setError(err.response?.data?.message || "Failed to load invoice");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (invoiceNo) {
      loadSale();
    }
  }, [invoiceNo]);

  const handleCancelSale = async (event) => {
    event.preventDefault();
    if (!sale) return;
    const trimmed = cancelReason.trim();
    if (!trimmed) {
      setCancelError("Cancellation reason is required.");
      return;
    }

    setCancelling(true);
    setCancelError("");
    try {
      const { data } = await api.patch(
        `/api/sales/${sale._id}/cancel`,
        { reason: trimmed },
        { headers: authHeader }
      );
      setSale(data);
      setShowCancelModal(false);
      setCancelReason("");
    } catch (err) {
      setCancelError(err.response?.data?.message || "Failed to cancel sale");
    } finally {
      setCancelling(false);
    }
  };

  if (loading) {
    return (
      <section className="rounded-2xl bg-white/80 p-6 shadow text-sm text-ink/60">
        Loading invoice...
      </section>
    );
  }

  if (error) {
    return (
      <section className="rounded-2xl border border-clay/30 bg-clay/10 p-6 text-sm text-clay">
        {error}
      </section>
    );
  }

  if (!sale) {
    return null;
  }

  return (
    <section className="space-y-6">
      <div className="rounded-2xl bg-white/80 p-6 shadow">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-2xl font-semibold">Invoice</h1>
              {sale.status === "cancelled" && (
                <span className="rounded-full border border-clay/30 bg-clay/10 px-2.5 py-0.5 text-xs font-bold uppercase text-clay">
                  Cancelled
                </span>
              )}
            </div>
            <p className="text-ink/60">{sale.invoiceNo}</p>
            <p className="text-xs text-ink/50">{formatDateTime(sale.createdAt)}</p>
            {sale.status === "cancelled" && sale.cancellationReason && (
              <p className="mt-2 text-xs text-clay">
                <strong>Cancellation Reason:</strong> {sale.cancellationReason}
              </p>
            )}
          </div>
          <div className="flex items-center gap-2">
            {role === "admin" && sale.status !== "cancelled" && (
              <button
                className="rounded-full border border-clay/40 bg-clay/10 px-4 py-2 text-xs font-semibold text-clay hover:bg-clay/20 transition"
                type="button"
                onClick={() => {
                  setCancelReason("");
                  setCancelError("");
                  setShowCancelModal(true);
                }}
              >
                Cancel Sale
              </button>
            )}
            <button
              className="rounded-full bg-ink px-4 py-2 text-xs font-semibold text-sand"
              type="button"
              onClick={() => window.print()}
            >
              Print
            </button>
          </div>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-[1.2fr_0.8fr]">
        <div className="rounded-2xl bg-white/80 p-6 shadow space-y-6">
          <div>
            <h2 className="text-lg font-semibold">New Order Items</h2>
            <div className="mt-3 space-y-3">
              {sale.items?.map((item) => (
                <div key={item.itemCode} className="flex items-center justify-between">
                  <div>
                    <div className="font-semibold">{item.itemName}</div>
                    <div className="text-sm text-ink/60">
                      {item.quantity} x {formatCurrency(item.sellingPrice)}
                    </div>
                  </div>
                  <div className="font-semibold">{formatCurrency(item.lineTotal)}</div>
                </div>
              ))}
            </div>
          </div>

          <div className="border-t border-slatewash pt-4">
            <h2 className="text-lg font-semibold">Return Items</h2>
            {sale.returns?.length ? (
              <div className="mt-3 space-y-3">
                {sale.returns.map((item) => (
                  <div key={`${item.itemCode}-${item.returnTotal}`} className="flex items-center justify-between">
                    <div>
                      <div className="font-semibold">{item.itemName}</div>
                      <div className="text-sm text-ink/60">
                        {item.quantity} x {formatCurrency(item.returnPrice)} ({item.condition})
                      </div>
                    </div>
                    <div className="font-semibold">- {formatCurrency(item.returnTotal)}</div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="mt-2 text-sm text-ink/60">No returns on this bill.</div>
            )}
          </div>
        </div>

        <div className="rounded-2xl bg-white/80 p-6 shadow space-y-3">
          <div className="flex justify-between text-sm">
            <span>Order Total</span>
            <span className="font-semibold">{formatCurrency(sale.orderTotal)}</span>
          </div>
          <div className="flex justify-between text-sm">
            <span>Less Return Total</span>
            <span className="font-semibold">{formatCurrency(sale.returnTotal)}</span>
          </div>
          <div className="flex justify-between text-sm">
            <span>Discount</span>
            <span className="font-semibold">{formatCurrency(sale.discount)}</span>
          </div>
          <div className="flex justify-between text-sm">
            <span>Net Payable</span>
            <span className="font-semibold">{formatCurrency(sale.netTotal)}</span>
          </div>
          <div className="flex justify-between text-sm">
            <span>Paid Amount</span>
            <span className="font-semibold">{formatCurrency(sale.paidAmount)}</span>
          </div>
          <div className="flex justify-between text-sm">
            <span>Due Amount</span>
            <span className="font-semibold">{formatCurrency(sale.dueAmount)}</span>
          </div>
          <div className="mt-4 rounded-2xl bg-slatewash/70 p-4 text-xs text-ink/70">
            Payment Method: {sale.paymentMethod}
          </div>
        </div>
      </div>

      {showCancelModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/60 px-4 backdrop-blur-sm">
          <form
            onSubmit={handleCancelSale}
            className="w-full max-w-md rounded-3xl bg-white p-6 shadow-2xl border border-slatewash space-y-4"
          >
            <div className="border-b border-slatewash pb-3">
              <span className="text-[10px] font-bold uppercase tracking-widest text-clay">
                Admin Sale Reversal
              </span>
              <h3 className="text-lg font-bold text-ink mt-0.5">Cancel {sale.invoiceNo}</h3>
            </div>
            <p className="text-xs text-ink/70">
              This will restore exact FIFO batch quantities to stock, reduce unpaid credit balance,
              and cancel any linked order.
            </p>
            {cancelError && (
              <div className="rounded-xl border border-clay/40 bg-clay/10 px-3 py-2 text-xs font-medium text-clay">
                {cancelError}
              </div>
            )}
            <div>
              <label className="block text-xs font-bold text-ink/70 uppercase tracking-wider mb-1.5">
                Cancellation Reason <span className="text-clay">*</span>
              </label>
              <textarea
                rows={3}
                required
                className="w-full rounded-xl border border-slatewash px-3 py-2 text-sm bg-white"
                placeholder="Enter cancellation reason..."
                value={cancelReason}
                onChange={(e) => {
                  setCancelReason(e.target.value);
                  if (cancelError) setCancelError("");
                }}
                disabled={cancelling}
              />
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-slatewash/60">
              <button
                type="button"
                onClick={() => setShowCancelModal(false)}
                disabled={cancelling}
                className="rounded-xl border border-slatewash px-4 py-2 text-xs font-semibold text-ink"
              >
                Keep Active
              </button>
              <button
                type="submit"
                disabled={cancelling || !cancelReason.trim()}
                className="rounded-xl bg-clay px-5 py-2 text-xs font-bold text-white disabled:opacity-50"
              >
                {cancelling ? "Cancelling..." : "Confirm Cancel Sale"}
              </button>
            </div>
          </form>
        </div>
      )}
    </section>
  );
};

export default InvoicePage;
