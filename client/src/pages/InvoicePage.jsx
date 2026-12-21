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

  const handlePrintInvoice = () => {
    if (!sale) return;
    const printWindow = window.open("", "_blank", "width=900,height=900");
    if (!printWindow) {
      setError("Pop-up blocked. Allow pop-ups to print.");
      return;
    }

    const escapeHtml = (unsafe) =>
      String(unsafe ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");

    const getRsCts = (val) => {
      const totalCents = Math.round(Number(val || 0) * 100);
      const rs = Math.floor(totalCents / 100);
      const cts = String(Math.abs(totalCents % 100)).padStart(2, "0");
      return { rs: rs.toLocaleString("en-LK"), cts };
    };

    const lotusEmblemSvg = `
      <svg style="height: 44px; width: 68px; flex-shrink: 0; margin-right: 10px;" viewBox="0 0 120 76" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
        <path d="M54 50 C40 48 25 45 14 38 C28 36 42 40 54 50 Z" fill="#96c11f" />
        <path d="M55 47 C38 40 24 31 15 19 C32 23 45 33 55 47 Z" fill="#96c11f" />
        <path d="M57 44 C46 31 37 18 33 6 C46 14 54 28 57 44 Z" fill="#96c11f" />
        <path d="M59 44 C56 26 57 12 61 2 C71 14 70 30 59 44 Z" fill="#0095a8" />
        <path d="M62 46 C66 30 76 17 87 10 C86 24 76 37 62 46 Z" fill="#0095a8" />
        <path d="M64 49 C74 37 88 29 102 26 C95 38 81 46 64 49 Z" fill="#0095a8" />
        <path d="M4 46 C18 60 40 60 66 52 C88 45 106 47 116 57 C104 52 88 53 67 60 C41 68 18 67 4 46 Z" fill="#0095a8" />
        <path d="M36 67 C56 64 82 55 110 56 C92 59 68 68 36 67 Z" fill="#96c11f" />
      </svg>
    `;

    const customerName = escapeHtml(sale.customer?.name || "Walk-in Customer");
    const customerAddress = escapeHtml(sale.customer?.address || "-");
    const customerPhone = escapeHtml(sale.customer?.phone || "-");
    const routeLabel = escapeHtml(sale.tripId?.route || "-");
    const repName = escapeHtml(sale.cashier?.name || "Field Sales Rep");
    const linkedOrderNo = sale.orderId?.orderNo || sale.orderNo || "";
    const paymentMethod = String(sale.paymentMethod || "cash").toLowerCase();
    const chequeBankVal = escapeHtml(sale.chequeBank || sale.bankName || "-");
    const chequeNoVal = escapeHtml(sale.chequeNo || "-");
    const chequeDateVal = sale.chequeDate
      ? escapeHtml(new Date(sale.chequeDate).toLocaleDateString("en-GB"))
      : "-";

    const orderTotal = Number(sale.orderTotal || sale.subtotal || 0);
    const returnTotal = Number(sale.returnTotal || 0);
    const discountTotal = Number(sale.discount || 0);
    const netTotal = Number(sale.netTotal || 0);
    const dueTotal = Number(sale.dueAmount || 0);
    const discountBase = Math.max(orderTotal - returnTotal, 0);
    const discountPercentVal =
      typeof sale.discountPercent === "number" && sale.discountPercent > 0
        ? sale.discountPercent
        : discountBase > 0 && discountTotal > 0
        ? Math.round((discountTotal / discountBase) * 100 * 10) / 10
        : 0;

    const orderTotalRsCts = getRsCts(orderTotal);
    const discountRsCts = getRsCts(discountTotal);
    const returnRsCts = getRsCts(returnTotal);
    const netTotalRsCts = getRsCts(netTotal);
    const dueTotalRsCts = getRsCts(dueTotal);

    const printRows = [];
    (sale.items || []).forEach((item) => {
      if (item.usedBatches && item.usedBatches.length > 0) {
        item.usedBatches.forEach((batch) => {
          printRows.push({
            itemName: item.itemName,
            unitPrice: batch.billingPrice,
            quantity: batch.qty,
            lineTotal: batch.lineTotal
          });
        });
      } else {
        printRows.push({
          itemName: item.itemName,
          unitPrice: item.billingPrice ?? item.sellingPrice,
          quantity: item.quantity,
          lineTotal: item.lineTotal
        });
      }
    });

    const itemsRows = printRows.map((row) => {
      const rate = getRsCts(row.unitPrice);
      const amount = getRsCts(row.lineTotal);
      return `
        <tr>
          <td style="padding: 6px 8px; border: 1px solid #000; font-weight: bold;">${escapeHtml(row.itemName || "-")}</td>
          <td style="padding: 6px 8px; border: 1px solid #000; text-align: right; font-family: monospace; font-weight: bold;">${rate.rs}</td>
          <td style="padding: 6px 8px; border: 1px solid #000; text-align: center; font-family: monospace; font-weight: bold;">${rate.cts}</td>
          <td style="padding: 6px 8px; border: 1px solid #000; text-align: center; font-weight: bold;">${row.quantity || 0}</td>
          <td style="padding: 6px 8px; border: 1px solid #000; text-align: right; font-family: monospace; font-weight: bold;">${amount.rs}</td>
          <td style="padding: 6px 8px; border: 1px solid #000; text-align: center; font-family: monospace; font-weight: bold;">${amount.cts}</td>
        </tr>
      `;
    });

    const minRows = 8;
    if (itemsRows.length > 0 && itemsRows.length < minRows) {
      for (let i = 0; i < minRows - itemsRows.length; i++) {
        itemsRows.push(`<tr class="filler-row"><td>&nbsp;</td><td>&nbsp;</td><td>&nbsp;</td><td>&nbsp;</td><td>&nbsp;</td><td>&nbsp;</td></tr>`);
      }
    }

    const rawReturns = Array.isArray(sale.returns) ? sale.returns : [];
    const hasMarketReturns = rawReturns.length > 0 || returnTotal > 0;
    const returnRowsHtml = rawReturns
      .map((ret) => {
        const cond = String(ret.condition || "expired").toLowerCase();
        const condLabel = cond === "resellable" ? "Resellable" : cond === "damaged" ? "Damaged" : "Expired";
        const rQty = Number(ret.quantity || 0);
        const rVal = Number(ret.returnTotal ?? rQty * Number(ret.returnPrice || 0));
        return `
          <tr>
            <td style="padding: 3px 5px; border: 1px solid #e2e8f0; font-weight: 600;">${escapeHtml(ret.itemName || ret.itemCode || "Item")}</td>
            <td style="padding: 3px 5px; border: 1px solid #e2e8f0; text-align: center; font-size: 9px; font-weight: 700;">${condLabel}</td>
            <td style="padding: 3px 5px; border: 1px solid #e2e8f0; text-align: center; font-family: monospace;">${rQty}</td>
            <td style="padding: 3px 5px; border: 1px solid #e2e8f0; text-align: right; font-family: monospace; font-weight: 700; color: #b91c1c;">${rVal.toLocaleString("en-LK", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
          </tr>
        `;
      })
      .join("");

    const dateStr = sale.createdAt
      ? new Date(sale.createdAt).toLocaleString("en-GB", { dateStyle: "short", timeStyle: "short" })
      : "-";

    const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>REDISTRIBUTOR SALES INVOICE - ${escapeHtml(sale.invoiceNo)}</title>
  <style>
    @page { size: A4 portrait; margin: 10mm; }
    * { box-sizing: border-box; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif; margin: 0; padding: 12px; color: #0f172a; background: #fff; font-size: 11px; }
    .card { max-width: 800px; margin: 0 auto; border: 2px solid #000; padding: 14px; background: #fff; }
    .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 1.5px solid #000; padding-bottom: 10px; margin-bottom: 10px; }
    .brand { display: flex; align-items: center; }
    .title { font-size: 18px; font-weight: 900; color: #0f766e; text-transform: uppercase; }
    .company { font-size: 11px; font-weight: 800; color: #0f172a; margin-top: 2px; }
    .meta { border: 1.5px solid #000; width: 260px; }
    .meta-head { display: flex; justify-content: space-between; padding: 5px 6px; font-weight: 800; background: #f1f5f9; border-bottom: 1.5px solid #000; }
    .meta-row { display: flex; border-bottom: 1px solid #000; }
    .meta-row:last-child { border-bottom: none; }
    .meta-lbl { width: 38%; padding: 3px 6px; font-weight: 700; border-right: 1px solid #000; background: #f8fafc; color: #475569; }
    .meta-val { width: 62%; padding: 3px 6px; font-weight: 700; }
    .cust { border: 1.5px solid #000; padding: 8px; margin-bottom: 10px; }
    .cust-title { font-weight: 800; text-transform: uppercase; color: #0f766e; margin-bottom: 4px; font-size: 10px; }
    .cust-line { display: flex; margin-bottom: 2px; font-weight: 600; }
    .cust-lbl { width: 70px; color: #475569; font-weight: 700; }
    table.items { width: 100%; border-collapse: collapse; border: 1.5px solid #000; }
    table.items th, table.items td { border: 1px solid #000; padding: 6px 8px; font-size: 11px; }
    table.items th { background: #f1f5f9; font-weight: 800; text-transform: uppercase; text-align: center; }
    table.items tr.filler-row td { height: 28px; border-top: 1px solid #e2e8f0; border-bottom: 1px solid #e2e8f0; }
    table.items tr.filler-row:last-child td { border-bottom: 1.5px solid #000; }
    .bottom { display: flex; margin-top: 10px; border: 1.5px solid #000; border-top: 2px solid #1e293b; page-break-inside: avoid; }
    .left { width: 50%; border-right: 1.5px solid #000; padding: 8px; }
    .right { width: 50%; }
    .sec-title { font-weight: 800; text-transform: uppercase; color: #0f766e; border-bottom: 1px solid #000; padding-bottom: 2px; margin-bottom: 8px; font-size: 10.5px; }
    .modes { display: flex; gap: 16px; margin-bottom: 10px; font-weight: 700; }
    .chk { border: 1px solid #000; display: inline-block; width: 13px; height: 13px; line-height: 11px; text-align: center; font-size: 9px; margin-right: 5px; font-family: monospace; }
    table.totals { width: 100%; border-collapse: collapse; font-size: 11px; }
    table.totals td { padding: 5px 8px; border-bottom: 1px solid #000; }
    table.totals tr:last-child td { border-bottom: none; }
    .sigs { display: flex; justify-content: space-between; margin-top: 48px; padding: 0 12px; page-break-inside: avoid; }
    .sig { width: 220px; text-align: center; }
    .sig-line { border-top: 1px dotted #000; margin-bottom: 4px; }
    .footer { margin-top: 28px; padding-top: 8px; border-top: 1px solid #000; font-size: 9px; color: #475569; line-height: 1.4; }
    @media print { body { padding: 0; } }
  </style>
</head>
<body>
  <div class="card">
    <div class="header">
      <div class="brand">
        ${lotusEmblemSvg}
        <div>
          <div class="title">REDISTRIBUTOR SALES INVOICE${sale.status === "cancelled" ? " (CANCELLED)" : ""}</div>
          <div class="company">JSP DISTRIBUTORS</div>
        </div>
      </div>
      <div class="meta">
        <div class="meta-head">
          <span>Invoice No :-</span>
          <span style="font-family: monospace; color: #b91c1c;">${escapeHtml(sale.invoiceNo)}</span>
        </div>
        ${linkedOrderNo ? `<div class="meta-row"><div class="meta-lbl">Order No</div><div class="meta-val" style="font-family: monospace; color: #0f766e;">${escapeHtml(linkedOrderNo)}</div></div>` : ""}
        <div class="meta-row"><div class="meta-lbl">Date</div><div class="meta-val">${escapeHtml(dateStr)}</div></div>
        <div class="meta-row"><div class="meta-lbl">Area</div><div class="meta-val">${routeLabel}</div></div>
        <div class="meta-row"><div class="meta-lbl">Rep</div><div class="meta-val">${repName}</div></div>
      </div>
    </div>

    <div class="cust">
      <div class="cust-title">Name & Address of the Customer :-</div>
      <div class="cust-line"><span class="cust-lbl">Name:</span><span>${customerName}</span></div>
      <div class="cust-line"><span class="cust-lbl">Address:</span><span>${customerAddress}</span></div>
      <div class="cust-line"><span class="cust-lbl">Phone:</span><span>${customerPhone}</span></div>
    </div>

    <table class="items">
      <thead>
        <tr>
          <th rowspan="2" style="width: 50%; text-align: left;">Product Description</th>
          <th colspan="2" style="width: 20%;">Rate</th>
          <th rowspan="2" style="width: 10%;">Qty.</th>
          <th colspan="2" style="width: 20%;">Amount</th>
        </tr>
        <tr>
          <th style="width: 13%;">Rs.</th>
          <th style="width: 7%;">Cts.</th>
          <th style="width: 13%;">Rs.</th>
          <th style="width: 7%;">Cts.</th>
        </tr>
      </thead>
      <tbody>
        ${itemsRows.join("") || `<tr><td colspan="6" style="text-align: center; padding: 60px;">No items</td></tr>`}
      </tbody>
    </table>

    <div class="bottom">
      <div class="left">
        <div class="sec-title">Mode of Payment</div>
        <div class="modes">
          <span><span class="chk">${paymentMethod === "cash" ? "✓" : "&nbsp;"}</span>Cash</span>
          <span><span class="chk">${paymentMethod === "credit" ? "✓" : "&nbsp;"}</span>Credit</span>
          <span><span class="chk">${paymentMethod === "cheque" ? "✓" : "&nbsp;"}</span>Cheque</span>
        </div>
        ${
          paymentMethod === "cheque"
            ? `<div style="display: flex; flex-direction: column; gap: 5px; font-size: 10.5px;">
                <div style="display: flex;"><span style="width: 78px; font-weight: 700; color: #475569;">Bank:</span><span style="flex: 1; border-bottom: 1px dotted #000; font-weight: 700;">${chequeBankVal}</span></div>
                <div style="display: flex;"><span style="width: 78px; font-weight: 700; color: #475569;">Cheque No:</span><span style="flex: 1; border-bottom: 1px dotted #000; font-family: monospace; font-weight: 700;">${chequeNoVal}</span></div>
                <div style="display: flex;"><span style="width: 78px; font-weight: 700; color: #475569;">Date:</span><span style="flex: 1; border-bottom: 1px dotted #000; font-weight: 700;">${chequeDateVal}</span></div>
              </div>`
            : ""
        }
        ${
          hasMarketReturns
            ? `<div style="margin-top: 10px; padding-top: 6px; border-top: 1px dashed #cbd5e1;">
                <div style="font-weight: 800; text-transform: uppercase; color: #b91c1c; font-size: 9.5px; margin-bottom: 4px;">Market Returns Deducted</div>
                ${
                  returnRowsHtml
                    ? `<table style="width: 100%; border-collapse: collapse; font-size: 9.5px; border: 1px solid #cbd5e1;">
                        <thead><tr style="background: #fef2f2; color: #991b1b;"><th style="text-align: left; padding: 3px 5px; border: 1px solid #fecaca;">Product</th><th style="padding: 3px 5px; border: 1px solid #fecaca;">Cond.</th><th style="padding: 3px 5px; border: 1px solid #fecaca;">Qty</th><th style="text-align: right; padding: 3px 5px; border: 1px solid #fecaca;">Value (Rs.)</th></tr></thead>
                        <tbody>${returnRowsHtml}</tbody>
                      </table>`
                    : `<div style="font-size: 10px; color: #b91c1c; font-weight: 700;">Return credit deducted: Rs. ${returnTotal.toLocaleString("en-LK", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div>`
                }
              </div>`
            : ""
        }
      </div>

      <div class="right">
        <table class="totals">
          <tbody>
            <tr>
              <td style="width: 60%; font-weight: 700; color: #475569; border-right: 1px solid #000; background: #f8fafc;">Total</td>
              <td style="width: 26%; text-align: right; font-family: monospace; font-weight: 700; border-right: 1px solid #000;">${orderTotalRsCts.rs}</td>
              <td style="width: 14%; text-align: center; font-family: monospace; font-weight: 700;">${orderTotalRsCts.cts}</td>
            </tr>
            ${
              discountTotal > 0
                ? `<tr>
                    <td style="font-weight: 700; color: #475569; border-right: 1px solid #000; background: #f8fafc;">Less Discount${discountPercentVal > 0 ? ` (${discountPercentVal}%)` : ""}</td>
                    <td style="text-align: right; font-family: monospace; font-weight: 700; color: #b91c1c; border-right: 1px solid #000;">${discountRsCts.rs}</td>
                    <td style="text-align: center; font-family: monospace; font-weight: 700; color: #b91c1c;">${discountRsCts.cts}</td>
                  </tr>`
                : ""
            }
            ${
              returnTotal > 0
                ? `<tr>
                    <td style="font-weight: 700; color: #475569; border-right: 1px solid #000; background: #f8fafc;">Market Returns</td>
                    <td style="text-align: right; font-family: monospace; font-weight: 700; color: #b91c1c; border-right: 1px solid #000;">${returnRsCts.rs}</td>
                    <td style="text-align: center; font-family: monospace; font-weight: 700; color: #b91c1c;">${returnRsCts.cts}</td>
                  </tr>`
                : ""
            }
            <tr style="background: #f1f5f9;">
              <td style="font-weight: 800; color: #0f766e; text-transform: uppercase; border-right: 1px solid #000;">Grand Total</td>
              <td style="text-align: right; font-family: monospace; font-weight: 900; color: #0f766e; border-right: 1px solid #000; font-size: 12px;">${netTotalRsCts.rs}</td>
              <td style="text-align: center; font-family: monospace; font-weight: 900; color: #0f766e; font-size: 12px;">${netTotalRsCts.cts}</td>
            </tr>
            <tr style="background: #fef2f2;">
              <td style="font-weight: 800; color: #b91c1c; text-transform: uppercase; border-right: 1px solid #000;">Due Balance</td>
              <td style="text-align: right; font-family: monospace; font-weight: 900; color: #b91c1c; border-right: 1px solid #000; font-size: 12px;">${dueTotalRsCts.rs}</td>
              <td style="text-align: center; font-family: monospace; font-weight: 900; color: #b91c1c; font-size: 12px;">${dueTotalRsCts.cts}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <div class="sigs">
      <div class="sig"><div class="sig-line"></div><strong>Name & Signature of Customer</strong></div>
      <div class="sig"><div class="sig-line"></div><strong>Name & Signature of Rep (${repName})</strong></div>
    </div>

    <div class="footer">
      <strong style="color: #0f172a;">JSP DISTRIBUTORS</strong><br />
      130/B, Padavi - Parackramapura<br />
      Tel: 0767761382 | Email: dilshanrajitha201@gmail.com
    </div>
  </div>
</body>
</html>`;

    printWindow.document.open();
    printWindow.document.write(html);
    printWindow.document.close();
    printWindow.focus();
    setTimeout(() => printWindow.print(), 250);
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
              onClick={handlePrintInvoice}
            >
              Print Invoice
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
            <span>Total</span>
            <span className="font-semibold">{formatCurrency(sale.orderTotal)}</span>
          </div>
          {Number(sale.discount || 0) > 0 && (
            <div className="flex justify-between text-sm text-clay">
              <span>
                Less Discount{Number(sale.discountPercent || 0) > 0 ? ` (${sale.discountPercent}%)` : ""}
              </span>
              <span className="font-semibold">- {formatCurrency(sale.discount)}</span>
            </div>
          )}
          {Number(sale.returnTotal || 0) > 0 && (
            <div className="flex justify-between text-sm text-clay">
              <span>Market Returns</span>
              <span className="font-semibold">- {formatCurrency(sale.returnTotal)}</span>
            </div>
          )}
          <div className="flex justify-between text-base font-bold border-t border-slatewash pt-2.5 text-leaf">
            <span>GRAND TOTAL</span>
            <span>{formatCurrency(sale.netTotal)}</span>
          </div>
          <div className="flex justify-between text-sm font-bold text-clay">
            <span>DUE BALANCE</span>
            <span>{formatCurrency(sale.dueAmount)}</span>
          </div>
          <div className="mt-4 rounded-2xl bg-slatewash/70 p-4 text-xs text-ink/70 space-y-1">
            <div>
              <strong>Payment Method:</strong> {String(sale.paymentMethod || "cash").toUpperCase()}
            </div>
            {sale.orderId?.orderNo && (
              <div>
                <strong>Order No:</strong> <span className="font-mono">{sale.orderId.orderNo}</span>
              </div>
            )}
            {String(sale.paymentMethod || "").toLowerCase() === "cheque" && (
              <div className="pt-1 border-t border-slatewash space-y-0.5">
                <div><strong>Bank:</strong> {sale.chequeBank || "-"}</div>
                <div><strong>Cheque No:</strong> {sale.chequeNo || "-"}</div>
                <div>
                  <strong>Cheque Date:</strong>{" "}
                  {sale.chequeDate ? new Date(sale.chequeDate).toLocaleDateString("en-GB") : "-"}
                </div>
              </div>
            )}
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
