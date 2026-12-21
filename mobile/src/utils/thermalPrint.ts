import * as Print from "expo-print";
import * as Sharing from "expo-sharing";
import * as FileSystem from "expo-file-system/legacy";
import { Paths } from "expo-file-system";
import { CustomerReturn, Order, Payment, Sale } from "../types";
import { COMPANY_DETAILS } from "../services/invoicePdf";
import {
  SafePrintResult,
  runExclusivePrintTask,
  safePrintHtml
} from "./printManager";

// 80mm paper width in PostScript points (80mm / 25.4 * 72 ≈ 226.77pt)
export const THERMAL_80MM_WIDTH_PT = 226;
// Standard 80mm thermal printer character width (Font A = 48 columns)
export const THERMAL_LINE_WIDTH = 48;

// Standard ESC/POS command sequences for direct Bluetooth SPP/BLE thermal printers
export const ESC_POS = {
  INIT: "\x1B\x40",
  ALIGN_LEFT: "\x1B\x61\x00",
  ALIGN_CENTER: "\x1B\x61\x01",
  ALIGN_RIGHT: "\x1B\x61\x02",
  BOLD_ON: "\x1B\x45\x01",
  BOLD_OFF: "\x1B\x45\x00",
  DOUBLE_HEIGHT_ON: "\x1B\x21\x10",
  DOUBLE_SIZE_ON: "\x1B\x21\x30",
  NORMAL_SIZE: "\x1B\x21\x00",
  FEED_3: "\n\n\n",
  PARTIAL_CUT: "\x1D\x56\x41\x03"
} as const;

export interface ThermalPrintOptions {
  isOrder?: boolean;
  routeName?: string;
  repName?: string;
  batches?: any[];
  batchMap?: Map<string, number> | Record<string, number>;
}

const escapeHtml = (unsafe?: string | number | null): string => {
  if (unsafe === undefined || unsafe === null) return "";
  return String(unsafe)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
};

const formatMoney = (val?: number | string | null): string =>
  Number(val || 0).toLocaleString("en-LK", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });

const formatDateTime = (iso?: string): string => {
  const d = iso ? new Date(iso) : new Date();
  if (isNaN(d.getTime())) return String(iso || "-");
  return (
    d.toLocaleDateString("en-GB") +
    " " +
    d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
  );
};

const formatDateOnly = (iso?: string): string => {
  if (!iso) return "-";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return String(iso);
  return d.toLocaleDateString("en-GB");
};

const formatConditionLabel = (condition?: string): string => {
  const c = String(condition || "expired").toLowerCase();
  if (c === "resellable") return "Resellable";
  if (c === "damaged") return "Damaged";
  return "Expired";
};

const formatPaymentMethodLabel = (method?: string): string => {
  if (!method || method === "not_collected") return "Not Collected";
  return method.toUpperCase();
};

const resolveItemDisplayName = (item: any): string => {
  const baseName =
    item.itemName ||
    item.product?.displayName ||
    item.product?.productName ||
    item.product?.name ||
    "Product";
  const variant =
    item.variant ||
    (typeof item.product === "object" && item.product !== null ? item.product.variant : "");
  if (variant && !String(baseName).toLowerCase().includes(String(variant).toLowerCase())) {
    return `${baseName} (${variant})`;
  }
  return String(baseName);
};

// ──────────────────────────────────────────────────────────────────────────────
// Plain-Text / ESC/POS Formatting Helpers (48 columns for 80mm paper)
// ──────────────────────────────────────────────────────────────────────────────

const repeatChar = (ch: string, count: number): string => ch.repeat(Math.max(0, count));

const dividerLine = (ch = "-", width = THERMAL_LINE_WIDTH): string => repeatChar(ch, width);

const centerLine = (text: string, width = THERMAL_LINE_WIDTH): string => {
  const clean = text.trim();
  if (clean.length >= width) return clean.slice(0, width);
  const padLeft = Math.floor((width - clean.length) / 2);
  return " ".repeat(padLeft) + clean;
};

const leftRightLine = (left: string, right: string, width = THERMAL_LINE_WIDTH): string => {
  const l = String(left || "");
  const r = String(right || "");
  const maxLeft = Math.max(1, width - r.length - 1);
  const clippedLeft = l.length > maxLeft ? l.slice(0, maxLeft) : l;
  const spaces = Math.max(1, width - clippedLeft.length - r.length);
  return `${clippedLeft}${" ".repeat(spaces)}${r}`;
};

const wrapText = (text: string, width = THERMAL_LINE_WIDTH): string[] => {
  const words = String(text || "").trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [""];
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    if (!current) {
      current = word.length > width ? word.slice(0, width) : word;
    } else if (current.length + 1 + word.length <= width) {
      current += " " + word;
    } else {
      lines.push(current);
      current = word.length > width ? word.slice(0, width) : word;
    }
  }
  if (current) lines.push(current);
  return lines;
};

/**
 * Encodes an ESC/POS receipt string into a Uint8Array ready for Bluetooth SPP / BLE write.
 */
export const encodeEscPosBytes = (escPosString: string): Uint8Array => {
  const bytes: number[] = [];
  for (let i = 0; i < escPosString.length; i++) {
    const code = escPosString.charCodeAt(i);
    bytes.push(code <= 0xff ? code : 0x3f);
  }
  return new Uint8Array(bytes);
};

// ──────────────────────────────────────────────────────────────────────────────
// Shared 80mm HTML Base Styles (Android Print / RawBT / expo-print compatible)
// ──────────────────────────────────────────────────────────────────────────────

const getThermalBaseStyles = () => `
  @page {
    size: 80mm auto;
    margin: 2mm;
  }
  * {
    box-sizing: border-box;
    -webkit-print-color-adjust: exact !important;
    print-color-adjust: exact !important;
  }
  html, body {
    margin: 0;
    padding: 0;
    width: 76mm;
    max-width: 76mm;
    background: #ffffff;
    color: #000000;
    font-family: "Courier New", Courier, "Liberation Mono", monospace;
    font-size: 11px;
    line-height: 1.3;
  }
  .receipt {
    width: 76mm;
    padding: 1.5mm 1mm 3mm 1mm;
  }
  .center {
    text-align: center;
  }
  .brand-name {
    font-size: 15px;
    font-weight: 900;
    letter-spacing: 0.6px;
    text-transform: uppercase;
  }
  .brand-sub {
    font-size: 9.5px;
    line-height: 1.25;
  }
  .doc-title {
    margin-top: 5px;
    padding: 3px 0;
    border-top: 1px dashed #000;
    border-bottom: 1px dashed #000;
    font-size: 12px;
    font-weight: 900;
    letter-spacing: 0.5px;
    text-transform: uppercase;
  }
  .order-note {
    margin-top: 3px;
    font-size: 9px;
    font-weight: 700;
    text-transform: uppercase;
  }
  .sep-dashed {
    border-top: 1px dashed #000;
    margin: 5px 0;
  }
  .sep-solid {
    border-top: 1.5px solid #000;
    margin: 5px 0;
  }
  .meta-block {
    margin-top: 5px;
    font-size: 10px;
  }
  .kv-row {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 6px;
    margin-bottom: 1.5px;
  }
  .kv-label {
    font-weight: 700;
    white-space: nowrap;
  }
  .kv-val {
    text-align: right;
    word-break: break-word;
  }
  .section-head {
    font-size: 10px;
    font-weight: 900;
    text-transform: uppercase;
    margin-bottom: 3px;
  }
  .item-entry {
    padding: 3px 0;
    border-bottom: 1px dotted #666;
    page-break-inside: avoid;
  }
  .item-entry:last-child {
    border-bottom: none;
  }
  .item-line1 {
    font-weight: 800;
    font-size: 10.5px;
    word-break: break-word;
  }
  .item-line2 {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 4px;
    font-size: 9.5px;
    margin-top: 1px;
  }
  .item-calc {
    flex: 1;
    word-break: break-word;
  }
  .item-amt {
    font-weight: 800;
    white-space: nowrap;
    text-align: right;
  }
  .batch-sub {
    padding-left: 6px;
    font-size: 9px;
    display: flex;
    justify-content: space-between;
    gap: 4px;
    margin-top: 1px;
  }
  .returns-box {
    margin: 4px 0;
    padding: 3px 0;
    border-top: 1px dashed #000;
    border-bottom: 1px dashed #000;
  }
  .ret-row {
    display: flex;
    justify-content: space-between;
    gap: 4px;
    font-size: 9.5px;
    margin-top: 1.5px;
  }
  .totals-block {
    margin-top: 4px;
    font-size: 10.5px;
  }
  .tot-row {
    display: flex;
    justify-content: space-between;
    margin-bottom: 2px;
  }
  .tot-grand {
    font-size: 12.5px;
    font-weight: 900;
    padding: 3px 0;
    border-top: 1px solid #000;
    border-bottom: 1px solid #000;
    margin: 3px 0;
  }
  .tot-due {
    font-size: 11.5px;
    font-weight: 900;
    margin-top: 2px;
  }
  .cheque-box {
    margin-top: 4px;
    padding-top: 4px;
    border-top: 1px dashed #000;
    font-size: 10px;
  }
  .signatures {
    display: flex;
    justify-content: space-between;
    gap: 8px;
    margin-top: 22px;
    page-break-inside: avoid;
  }
  .sig-col {
    flex: 1;
    text-align: center;
  }
  .sig-line {
    border-top: 1px dotted #000;
    margin-bottom: 3px;
  }
  .sig-label {
    font-size: 9px;
    font-weight: 700;
  }
  .footer-note {
    margin-top: 10px;
    padding-top: 4px;
    border-top: 1px dashed #000;
    text-align: center;
    font-size: 9px;
  }
`;

// ──────────────────────────────────────────────────────────────────────────────
// Data Normalization for Sales Invoices & Order Confirmations
// ──────────────────────────────────────────────────────────────────────────────

interface NormalizedLineItem {
  name: string;
  itemCode: string;
  qty: number;
  billingPrice: number;
  sellingPrice: number | null;
  lineTotal: number;
  batches: {
    label: string;
    batchNo: string;
    qty: number;
    billingPrice: number;
    sellingPrice: number | null;
    lineTotal: number;
  }[];
}

interface NormalizedReturnLine {
  name: string;
  condition: string;
  qty: number;
  returnPrice: number;
  amount: number;
  reason?: string;
}

const normalizeInvoiceOrOrder = (doc: Sale | Order, options?: ThermalPrintOptions) => {
  const isOrder = options?.isOrder ?? (!("invoiceNo" in doc) && "orderNo" in doc);
  const docNo = "invoiceNo" in doc ? doc.invoiceNo : (doc as Order).orderNo || "";
  const linkedOrderNo = !isOrder
    ? doc.orderNo ||
      (typeof (doc as Sale).orderId === "object" && (doc as Sale).orderId !== null
        ? ((doc as Sale).orderId as { orderNo?: string }).orderNo || ""
        : "")
    : "";

  const documentTitle = isOrder ? "ORDER CONFIRMATION" : "SALES INVOICE";

  const customerObj =
    typeof doc.customer === "object" && doc.customer !== null ? doc.customer : null;
  const customerName = customerObj?.name || "Walk-in Customer";
  const customerPhone = customerObj?.phone || "";
  const customerAddress = customerObj?.address || "";

  const tripRoute =
    typeof (doc as any).tripId === "object" && (doc as any).tripId?.route
      ? String((doc as any).tripId.route)
      : options?.routeName || "";

  const cashierObj =
    typeof doc.cashier === "object" && doc.cashier !== null ? doc.cashier : null;
  const repName = cashierObj?.name || options?.repName || "Sales Rep";

  // Batch lookup map
  const batchLookup = new Map<string, { sellingPrice?: number; billingPrice?: number }>();
  if (options?.batchMap) {
    if (options.batchMap instanceof Map) {
      options.batchMap.forEach((v, k) => batchLookup.set(k, { sellingPrice: v }));
    } else {
      Object.entries(options.batchMap).forEach(([k, v]) =>
        batchLookup.set(k, { sellingPrice: Number(v) })
      );
    }
  }
  if (Array.isArray(options?.batches)) {
    options.batches.forEach((b: any) => {
      const sp =
        b.sellingPrice !== undefined && Number(b.sellingPrice) > 0
          ? Number(b.sellingPrice)
          : undefined;
      const bp =
        b.billingPrice !== undefined && Number(b.billingPrice) > 0
          ? Number(b.billingPrice)
          : undefined;
      if (b._id) batchLookup.set(String(b._id), { sellingPrice: sp, billingPrice: bp });
      if (b.batchId) batchLookup.set(String(b.batchId), { sellingPrice: sp, billingPrice: bp });
      if (b.batchNo) batchLookup.set(String(b.batchNo), { sellingPrice: sp, billingPrice: bp });
    });
  }

  const items: NormalizedLineItem[] = (doc.items || []).map((item: any) => {
    const qty = Number(item.quantity || 0);
    const billingPrice =
      item.billingPrice !== undefined && item.billingPrice !== null
        ? Number(item.billingPrice)
        : item.unitPrice !== undefined && item.unitPrice !== null
        ? Number(item.unitPrice)
        : 0;
    const lineTotal =
      item.lineTotal !== undefined && item.lineTotal !== null
        ? Number(item.lineTotal)
        : qty * billingPrice;

    const rawItemSelling =
      item.sellingPrice !== undefined &&
      item.sellingPrice !== null &&
      !isNaN(Number(item.sellingPrice)) &&
      Number(item.sellingPrice) > 0
        ? Number(item.sellingPrice)
        : typeof item.product === "object" &&
          item.product !== null &&
          Number(item.product.currentSellingPrice) > 0
        ? Number(item.product.currentSellingPrice)
        : null;

    const usedBatches = Array.isArray(item.usedBatches)
      ? item.usedBatches
      : Array.isArray(item.allocations)
      ? item.allocations
      : [];

    const batches = usedBatches.map((b: any, idx: number) => {
      const rawQty =
        b.quantity !== undefined && b.quantity !== null
          ? b.quantity
          : b.qty !== undefined && b.qty !== null
          ? b.qty
          : 0;
      const bQty = Number(rawQty) > 0 ? Number(rawQty) : 0;
      const bBilling = Number(
        b.billingPrice !== undefined && b.billingPrice !== null ? b.billingPrice : billingPrice
      );
      const bLineTotal = Number(
        b.lineTotal !== undefined && b.lineTotal !== null ? b.lineTotal : bQty * bBilling
      );

      let bSelling: number | null = null;
      if (
        b.sellingPrice !== undefined &&
        b.sellingPrice !== null &&
        Number(b.sellingPrice) > 0
      ) {
        bSelling = Number(b.sellingPrice);
      } else if (
        typeof b.batchId === "object" &&
        b.batchId !== null &&
        Number(b.batchId.sellingPrice) > 0
      ) {
        bSelling = Number(b.batchId.sellingPrice);
      } else if (b.batchId && batchLookup.get(String(b.batchId))?.sellingPrice) {
        bSelling = batchLookup.get(String(b.batchId))!.sellingPrice!;
      } else if (b.batchNo && batchLookup.get(String(b.batchNo))?.sellingPrice) {
        bSelling = batchLookup.get(String(b.batchNo))!.sellingPrice!;
      }

      if (bSelling === null && rawItemSelling !== null) {
        bSelling = rawItemSelling;
      }

      return {
        label: b.label || `F${idx + 1}`,
        batchNo: b.batchNo || "-",
        qty: bQty,
        billingPrice: bBilling,
        sellingPrice: bSelling,
        lineTotal: bLineTotal
      };
    });

    const singleBatch = batches.length === 1 ? batches[0] : null;
    return {
      name: resolveItemDisplayName(item),
      itemCode: item.itemCode || "-",
      qty,
      billingPrice: singleBatch ? singleBatch.billingPrice : billingPrice,
      sellingPrice: singleBatch?.sellingPrice ?? rawItemSelling,
      lineTotal,
      batches
    };
  });

  // Market returns breakdown
  const rawReturns: any[] =
    Array.isArray((doc as any).returns) && (doc as any).returns.length > 0
      ? (doc as any).returns
      : Array.isArray((doc as any).returnItems)
      ? (doc as any).returnItems
      : [];

  const returnItems: NormalizedReturnLine[] = rawReturns.map((ret: any) => {
    const qty = Number(ret.quantity || 0);
    const returnPrice = Number(ret.returnPrice || 0);
    const amount = Number(
      ret.returnTotal !== undefined && ret.returnTotal !== null
        ? ret.returnTotal
        : ret.lineTotal !== undefined && ret.lineTotal !== null
        ? ret.lineTotal
        : qty * returnPrice
    );
    return {
      name:
        ret.itemName ||
        ret.productName ||
        ret.product?.displayName ||
        ret.product?.name ||
        ret.itemCode ||
        "Returned Item",
      condition: formatConditionLabel(ret.condition),
      qty,
      returnPrice,
      amount,
      reason: ret.reason
    };
  });

  const orderTotal = Number(doc.orderTotal || (doc as any).subtotal || 0);
  const discount = Number(doc.discount || 0);
  const returnTotal = Number(doc.returnTotal || 0);
  const baseForDiscount = Math.max(0, orderTotal - returnTotal);
  const discountPercent =
    typeof (doc as any).discountPercent === "number" && (doc as any).discountPercent > 0
      ? Number((doc as any).discountPercent)
      : baseForDiscount > 0 && discount > 0
      ? Math.round((discount / baseForDiscount) * 100 * 10) / 10
      : 0;
  const grandTotal = Number(doc.netTotal || 0);
  const dueBalance = Number(doc.dueAmount || 0);

  const paymentMethod = String(doc.paymentMethod || "cash").toLowerCase();
  const isCheque = paymentMethod === "cheque";
  const chequeBank = doc.chequeBank || (doc as any).bankName || "-";
  const chequeNo = doc.chequeNo || "-";
  const chequeDate = formatDateOnly(doc.chequeDate);

  const isCancelled =
    (!isOrder && (doc as Sale).status === "cancelled") ||
    (isOrder && (doc as Order).orderStatus === "cancelled");

  return {
    isOrder,
    docNo,
    linkedOrderNo,
    documentTitle,
    createdAt: formatDateTime(doc.createdAt),
    customerName,
    customerPhone,
    customerAddress,
    tripRoute,
    repName,
    items,
    returnItems,
    orderTotal,
    discount,
    discountPercent,
    returnTotal,
    grandTotal,
    dueBalance,
    paymentMethod,
    isCheque,
    chequeBank,
    chequeNo,
    chequeDate,
    isCancelled
  };
};

// ──────────────────────────────────────────────────────────────────────────────
// 1. SALES INVOICE (INV-*) & ORDER CONFIRMATION (ORD-*) — 80mm HTML & ESC/POS
// ──────────────────────────────────────────────────────────────────────────────

export const generateThermalInvoiceHtml = (
  doc: Sale | Order,
  options?: ThermalPrintOptions
): string => {
  const data = normalizeInvoiceOrOrder(doc, options);

  const itemsHtml =
    data.items.length === 0
      ? `<div class="center" style="padding: 8px 0; font-size: 10px;">No items</div>`
      : data.items
          .map((item) => {
            if (item.batches.length > 1) {
              const batchHtml = item.batches
                .map((b) => {
                  const refPart =
                    b.sellingPrice !== null ? ` (Ref:${formatMoney(b.sellingPrice)})` : "";
                  return `
                    <div class="batch-sub">
                      <span>${escapeHtml(b.label)} ${b.qty}x${formatMoney(b.billingPrice)}${escapeHtml(refPart)}</span>
                      <span>${formatMoney(b.lineTotal)}</span>
                    </div>
                  `;
                })
                .join("");

              return `
                <div class="item-entry">
                  <div class="item-line1">${escapeHtml(item.name)}</div>
                  <div class="item-line2">
                    <span class="item-calc">${item.qty} units (Multi-Batch)</span>
                    <span class="item-amt">= ${formatMoney(item.lineTotal)}</span>
                  </div>
                  ${batchHtml}
                </div>
              `;
            }

            const refText =
              item.sellingPrice !== null ? ` (Ref: ${formatMoney(item.sellingPrice)})` : "";
            return `
              <div class="item-entry">
                <div class="item-line1">${escapeHtml(item.name)}</div>
                <div class="item-line2">
                  <span class="item-calc">${item.qty} × ${formatMoney(item.billingPrice)}${escapeHtml(refText)}</span>
                  <span class="item-amt">= ${formatMoney(item.lineTotal)}</span>
                </div>
              </div>
            `;
          })
          .join("");

  const hasReturns = data.returnTotal > 0 || data.returnItems.length > 0;
  const returnsBreakdownHtml = hasReturns
    ? `
      <div class="returns-box">
        <div class="section-head">Market Returns Deducted</div>
        ${
          data.returnItems.length > 0
            ? data.returnItems
                .map(
                  (r) => `
                <div class="ret-row">
                  <span>${escapeHtml(r.name)} [${escapeHtml(r.condition)}] ×${r.qty}</span>
                  <span style="white-space: nowrap; font-weight: 700;">-${formatMoney(r.amount)}</span>
                </div>
              `
                )
                .join("")
            : `<div class="ret-row"><span>Return Credit Deducted</span><span style="font-weight: 700;">-${formatMoney(data.returnTotal)}</span></div>`
        }
      </div>
    `
    : "";

  const chequeHtml = data.isCheque
    ? `
      <div class="cheque-box">
        <div class="section-head">Cheque Details</div>
        <div class="kv-row"><span class="kv-label">Bank:</span><span class="kv-val">${escapeHtml(data.chequeBank)}</span></div>
        <div class="kv-row"><span class="kv-label">Cheque No:</span><span class="kv-val">${escapeHtml(data.chequeNo)}</span></div>
        <div class="kv-row"><span class="kv-label">Date:</span><span class="kv-val">${escapeHtml(data.chequeDate)}</span></div>
      </div>
    `
    : "";

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(data.documentTitle)} - ${escapeHtml(data.docNo)}</title>
  <style>${getThermalBaseStyles()}</style>
</head>
<body>
  <div class="receipt">
    <div class="center">
      <div class="brand-name">${escapeHtml(COMPANY_DETAILS.name)}</div>
      <div class="brand-sub">${escapeHtml(COMPANY_DETAILS.address)}</div>
      <div class="brand-sub">Tel: ${escapeHtml(COMPANY_DETAILS.tel)}</div>
      <div class="doc-title">${escapeHtml(data.documentTitle)}${data.isCancelled ? " (CANCELLED)" : ""}</div>
      ${data.isOrder ? `<div class="order-note">Stock Reserved • Pending Delivery</div>` : ""}
    </div>

    <div class="meta-block">
      <div class="kv-row">
        <span class="kv-label">${data.isOrder ? "Order No:" : "Invoice No:"}</span>
        <span class="kv-val" style="font-weight: 900;">${escapeHtml(data.docNo)}</span>
      </div>
      ${
        data.linkedOrderNo
          ? `<div class="kv-row"><span class="kv-label">Order No:</span><span class="kv-val">${escapeHtml(data.linkedOrderNo)}</span></div>`
          : ""
      }
      <div class="kv-row">
        <span class="kv-label">Date:</span>
        <span class="kv-val">${escapeHtml(data.createdAt)}</span>
      </div>
      <div class="kv-row">
        <span class="kv-label">Customer:</span>
        <span class="kv-val" style="font-weight: 800;">${escapeHtml(data.customerName)}</span>
      </div>
      ${
        data.customerPhone
          ? `<div class="kv-row"><span class="kv-label">Phone:</span><span class="kv-val">${escapeHtml(data.customerPhone)}</span></div>`
          : ""
      }
      ${
        data.tripRoute
          ? `<div class="kv-row"><span class="kv-label">Route:</span><span class="kv-val">${escapeHtml(data.tripRoute)}</span></div>`
          : ""
      }
      <div class="kv-row">
        <span class="kv-label">Rep:</span>
        <span class="kv-val">${escapeHtml(data.repName)}</span>
      </div>
      ${
        data.paymentMethod && data.paymentMethod !== "not_collected"
          ? `<div class="kv-row"><span class="kv-label">Payment:</span><span class="kv-val" style="font-weight: 800;">${escapeHtml(formatPaymentMethodLabel(data.paymentMethod))}</span></div>`
          : ""
      }
    </div>

    <div class="sep-solid"></div>
    <div class="section-head">Items</div>
    ${itemsHtml}
    <div class="sep-solid"></div>

    ${returnsBreakdownHtml}

    <!-- Simplified Totals Block -->
    <div class="totals-block">
      <div class="tot-row">
        <span>Total</span>
        <span>Rs. ${formatMoney(data.orderTotal)}</span>
      </div>
      ${
        data.discount > 0
          ? `<div class="tot-row">
              <span>Less Discount${data.discountPercent > 0 ? ` (${data.discountPercent}%)` : ""}</span>
              <span>-Rs. ${formatMoney(data.discount)}</span>
            </div>`
          : ""
      }
      ${
        data.returnTotal > 0
          ? `<div class="tot-row">
              <span>Market Returns</span>
              <span>-Rs. ${formatMoney(data.returnTotal)}</span>
            </div>`
          : ""
      }
      <div class="tot-row tot-grand">
        <span>GRAND TOTAL</span>
        <span>Rs. ${formatMoney(data.grandTotal)}</span>
      </div>
      <div class="tot-row tot-due">
        <span>DUE BALANCE</span>
        <span>Rs. ${formatMoney(data.dueBalance)}</span>
      </div>
    </div>

    ${chequeHtml}

    <div class="signatures">
      <div class="sig-col">
        <div class="sig-line"></div>
        <div class="sig-label">Customer Sign</div>
      </div>
      <div class="sig-col">
        <div class="sig-line"></div>
        <div class="sig-label">Rep Sign</div>
      </div>
    </div>

    <div class="footer-note">
      Thank you for your business!<br />
      ${escapeHtml(COMPANY_DETAILS.name)}
    </div>
  </div>
</body>
</html>`;
};

/**
 * Plain-text 48-column ESC/POS receipt formatter for direct Bluetooth thermal printing.
 */
export const formatThermalInvoiceEscPos = (
  doc: Sale | Order,
  options?: ThermalPrintOptions
): { plainText: string; escPos: string; bytes: Uint8Array } => {
  const data = normalizeInvoiceOrOrder(doc, options);
  const lines: string[] = [];

  lines.push(centerLine(COMPANY_DETAILS.name));
  lines.push(centerLine(COMPANY_DETAILS.address));
  lines.push(centerLine(`Tel: ${COMPANY_DETAILS.tel}`));
  lines.push(dividerLine("="));
  lines.push(centerLine(`${data.documentTitle}${data.isCancelled ? " (CANCELLED)" : ""}`));
  if (data.isOrder) {
    lines.push(centerLine("STOCK RESERVED - PENDING DELIVERY"));
  }
  lines.push(dividerLine("-"));

  lines.push(leftRightLine(data.isOrder ? "Order No:" : "Invoice No:", data.docNo));
  if (data.linkedOrderNo) {
    lines.push(leftRightLine("Order No:", data.linkedOrderNo));
  }
  lines.push(leftRightLine("Date:", data.createdAt));
  lines.push(leftRightLine("Customer:", data.customerName));
  if (data.customerPhone) {
    lines.push(leftRightLine("Phone:", data.customerPhone));
  }
  if (data.tripRoute) {
    lines.push(leftRightLine("Route:", data.tripRoute));
  }
  lines.push(leftRightLine("Rep:", data.repName));
  if (data.paymentMethod && data.paymentMethod !== "not_collected") {
    lines.push(leftRightLine("Payment:", formatPaymentMethodLabel(data.paymentMethod)));
  }

  lines.push(dividerLine("="));
  lines.push("ITEMS");
  lines.push(dividerLine("-"));

  for (const item of data.items) {
    for (const nameLine of wrapText(item.name)) {
      lines.push(nameLine);
    }
    if (item.batches.length > 1) {
      lines.push(leftRightLine(`  ${item.qty} units (Multi-Batch)`, `= ${formatMoney(item.lineTotal)}`));
      for (const b of item.batches) {
        const refPart = b.sellingPrice !== null ? ` (Ref:${formatMoney(b.sellingPrice)})` : "";
        lines.push(
          leftRightLine(
            `  ${b.label} ${b.qty}x${formatMoney(b.billingPrice)}${refPart}`,
            formatMoney(b.lineTotal)
          )
        );
      }
    } else {
      const refPart = item.sellingPrice !== null ? ` (Ref:${formatMoney(item.sellingPrice)})` : "";
      lines.push(
        leftRightLine(
          `  ${item.qty} x ${formatMoney(item.billingPrice)}${refPart}`,
          `= ${formatMoney(item.lineTotal)}`
        )
      );
    }
  }

  lines.push(dividerLine("-"));

  if (data.returnTotal > 0 || data.returnItems.length > 0) {
    lines.push("MARKET RETURNS DEDUCTED");
    if (data.returnItems.length > 0) {
      for (const ret of data.returnItems) {
        lines.push(
          leftRightLine(
            `${ret.name} [${ret.condition}] x${ret.qty}`,
            `-${formatMoney(ret.amount)}`
          )
        );
      }
    } else {
      lines.push(leftRightLine("Return Credit", `-${formatMoney(data.returnTotal)}`));
    }
    lines.push(dividerLine("-"));
  }

  // Simplified totals block
  lines.push(leftRightLine("Total", `Rs. ${formatMoney(data.orderTotal)}`));
  if (data.discount > 0) {
    const discLabel =
      data.discountPercent > 0 ? `Less Discount (${data.discountPercent}%)` : "Less Discount";
    lines.push(leftRightLine(discLabel, `-Rs. ${formatMoney(data.discount)}`));
  }
  if (data.returnTotal > 0) {
    lines.push(leftRightLine("Market Returns", `-Rs. ${formatMoney(data.returnTotal)}`));
  }
  lines.push(dividerLine("="));
  lines.push(leftRightLine("GRAND TOTAL", `Rs. ${formatMoney(data.grandTotal)}`));
  lines.push(leftRightLine("DUE BALANCE", `Rs. ${formatMoney(data.dueBalance)}`));
  lines.push(dividerLine("="));

  if (data.isCheque) {
    lines.push("CHEQUE DETAILS");
    lines.push(leftRightLine("Bank:", data.chequeBank));
    lines.push(leftRightLine("Cheque No:", data.chequeNo));
    lines.push(leftRightLine("Date:", data.chequeDate));
    lines.push(dividerLine("-"));
  }

  lines.push("");
  lines.push("");
  lines.push(leftRightLine("..................", ".................."));
  lines.push(leftRightLine("  Customer Sign   ", "     Rep Sign     "));
  lines.push(dividerLine("-"));
  lines.push(centerLine("Thank you for your business!"));
  lines.push(centerLine(COMPANY_DETAILS.name));

  const plainText = lines.join("\n");
  const escPos =
    ESC_POS.INIT +
    ESC_POS.ALIGN_LEFT +
    plainText +
    ESC_POS.FEED_3 +
    ESC_POS.PARTIAL_CUT;

  return {
    plainText,
    escPos,
    bytes: encodeEscPosBytes(escPos)
  };
};

// ──────────────────────────────────────────────────────────────────────────────
// 2. PAYMENT RECEIPT (PAY-*) — 80mm HTML & ESC/POS
// ──────────────────────────────────────────────────────────────────────────────

const normalizePayment = (payment: Payment, options?: ThermalPrintOptions) => {
  const customerObj =
    typeof payment.customer === "object" && payment.customer !== null ? payment.customer : null;
  const customerName = customerObj?.name || "Customer";
  const customerPhone = customerObj?.phone || "";
  const repName =
    typeof payment.receivedBy === "object" && payment.receivedBy !== null
      ? payment.receivedBy.name
      : options?.repName || "Sales Rep";
  const tripNo =
    typeof payment.tripId === "object" && payment.tripId !== null ? payment.tripId.tripNo : "";
  const tripRoute =
    typeof payment.tripId === "object" && payment.tripId !== null
      ? payment.tripId.route || options?.routeName || ""
      : options?.routeName || "";

  const paymentMethod = String(payment.paymentMethod || "cash").toLowerCase();
  const isCheque = paymentMethod === "cheque";
  const chequeBank = payment.bankName || "-";
  const chequeNo = payment.chequeNo || "-";
  const chequeDate = formatDateOnly(payment.chequeDate);
  const chequeStatus = payment.chequeStatus ? payment.chequeStatus.toUpperCase() : "PENDING";

  return {
    paymentNo: payment.paymentNo || "PAY",
    createdAt: formatDateTime(payment.createdAt),
    customerName,
    customerPhone,
    repName,
    tripNo,
    tripRoute,
    amount: Number(payment.amount || 0),
    paymentMethod,
    isCheque,
    chequeBank,
    chequeNo,
    chequeDate,
    chequeStatus,
    bounceReason: payment.chequeBounceReason || "",
    allocations: payment.allocations || [],
    note: payment.note || ""
  };
};

export const generateThermalPaymentHtml = (
  payment: Payment,
  options?: ThermalPrintOptions
): string => {
  const data = normalizePayment(payment, options);

  const allocationsHtml =
    data.allocations.length > 0
      ? `
        <div class="sep-dashed"></div>
        <div class="section-head">Allocated Invoices</div>
        ${data.allocations
          .map(
            (a) => `
          <div class="kv-row">
            <span>${escapeHtml(a.invoiceNo)}</span>
            <span style="font-weight: 800;">Rs. ${formatMoney(a.allocatedAmount)}</span>
          </div>
        `
          )
          .join("")}
      `
      : "";

  const chequeHtml = data.isCheque
    ? `
      <div class="cheque-box">
        <div class="section-head">Cheque Details</div>
        <div class="kv-row"><span class="kv-label">Bank:</span><span class="kv-val">${escapeHtml(data.chequeBank)}</span></div>
        <div class="kv-row"><span class="kv-label">Cheque No:</span><span class="kv-val">${escapeHtml(data.chequeNo)}</span></div>
        <div class="kv-row"><span class="kv-label">Date:</span><span class="kv-val">${escapeHtml(data.chequeDate)}</span></div>
        <div class="kv-row"><span class="kv-label">Status:</span><span class="kv-val">${escapeHtml(data.chequeStatus)}</span></div>
        ${
          data.bounceReason
            ? `<div class="kv-row"><span class="kv-label">Bounce Reason:</span><span class="kv-val">${escapeHtml(data.bounceReason)}</span></div>`
            : ""
        }
      </div>
    `
    : "";

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>PAYMENT RECEIPT - ${escapeHtml(data.paymentNo)}</title>
  <style>${getThermalBaseStyles()}</style>
</head>
<body>
  <div class="receipt">
    <div class="center">
      <div class="brand-name">${escapeHtml(COMPANY_DETAILS.name)}</div>
      <div class="brand-sub">${escapeHtml(COMPANY_DETAILS.address)}</div>
      <div class="brand-sub">Tel: ${escapeHtml(COMPANY_DETAILS.tel)}</div>
      <div class="doc-title">PAYMENT RECEIPT</div>
    </div>

    <div class="meta-block">
      <div class="kv-row">
        <span class="kv-label">Receipt No:</span>
        <span class="kv-val" style="font-weight: 900;">${escapeHtml(data.paymentNo)}</span>
      </div>
      <div class="kv-row">
        <span class="kv-label">Date:</span>
        <span class="kv-val">${escapeHtml(data.createdAt)}</span>
      </div>
      <div class="kv-row">
        <span class="kv-label">Customer:</span>
        <span class="kv-val" style="font-weight: 800;">${escapeHtml(data.customerName)}</span>
      </div>
      ${
        data.customerPhone
          ? `<div class="kv-row"><span class="kv-label">Phone:</span><span class="kv-val">${escapeHtml(data.customerPhone)}</span></div>`
          : ""
      }
      ${
        data.tripRoute
          ? `<div class="kv-row"><span class="kv-label">Route:</span><span class="kv-val">${escapeHtml(data.tripRoute)}</span></div>`
          : ""
      }
      <div class="kv-row">
        <span class="kv-label">Collected By:</span>
        <span class="kv-val">${escapeHtml(data.repName)}</span>
      </div>
      <div class="kv-row">
        <span class="kv-label">Mode:</span>
        <span class="kv-val" style="font-weight: 800;">${escapeHtml(formatPaymentMethodLabel(data.paymentMethod))}</span>
      </div>
    </div>

    ${allocationsHtml}

    <div class="totals-block" style="margin-top: 6px;">
      <div class="tot-row tot-grand">
        <span>AMOUNT RECEIVED</span>
        <span>Rs. ${formatMoney(data.amount)}</span>
      </div>
    </div>

    ${chequeHtml}

    ${
      data.note
        ? `<div class="sep-dashed"></div><div style="font-size: 9.5px;"><strong>Note:</strong> ${escapeHtml(data.note)}</div>`
        : ""
    }

    <div class="signatures">
      <div class="sig-col">
        <div class="sig-line"></div>
        <div class="sig-label">Customer Sign</div>
      </div>
      <div class="sig-col">
        <div class="sig-line"></div>
        <div class="sig-label">Rep Sign</div>
      </div>
    </div>

    <div class="footer-note">
      Payment credited to customer ledger.<br />
      ${escapeHtml(COMPANY_DETAILS.name)}
    </div>
  </div>
</body>
</html>`;
};

export const formatThermalPaymentEscPos = (
  payment: Payment,
  options?: ThermalPrintOptions
): { plainText: string; escPos: string; bytes: Uint8Array } => {
  const data = normalizePayment(payment, options);
  const lines: string[] = [];

  lines.push(centerLine(COMPANY_DETAILS.name));
  lines.push(centerLine(COMPANY_DETAILS.address));
  lines.push(centerLine(`Tel: ${COMPANY_DETAILS.tel}`));
  lines.push(dividerLine("="));
  lines.push(centerLine("PAYMENT RECEIPT"));
  lines.push(dividerLine("-"));

  lines.push(leftRightLine("Receipt No:", data.paymentNo));
  lines.push(leftRightLine("Date:", data.createdAt));
  lines.push(leftRightLine("Customer:", data.customerName));
  if (data.customerPhone) lines.push(leftRightLine("Phone:", data.customerPhone));
  if (data.tripRoute) lines.push(leftRightLine("Route:", data.tripRoute));
  lines.push(leftRightLine("Collected By:", data.repName));
  lines.push(leftRightLine("Payment Mode:", formatPaymentMethodLabel(data.paymentMethod)));

  if (data.allocations.length > 0) {
    lines.push(dividerLine("-"));
    lines.push("ALLOCATED INVOICES");
    for (const a of data.allocations) {
      lines.push(leftRightLine(a.invoiceNo, `Rs. ${formatMoney(a.allocatedAmount)}`));
    }
  }

  lines.push(dividerLine("="));
  lines.push(leftRightLine("AMOUNT RECEIVED", `Rs. ${formatMoney(data.amount)}`));
  lines.push(dividerLine("="));

  if (data.isCheque) {
    lines.push("CHEQUE DETAILS");
    lines.push(leftRightLine("Bank:", data.chequeBank));
    lines.push(leftRightLine("Cheque No:", data.chequeNo));
    lines.push(leftRightLine("Date:", data.chequeDate));
    lines.push(leftRightLine("Status:", data.chequeStatus));
    if (data.bounceReason) {
      lines.push(`Bounce Reason: ${data.bounceReason}`);
    }
    lines.push(dividerLine("-"));
  }

  if (data.note) {
    for (const nLine of wrapText(`Note: ${data.note}`)) {
      lines.push(nLine);
    }
    lines.push(dividerLine("-"));
  }

  lines.push("");
  lines.push("");
  lines.push(leftRightLine("..................", ".................."));
  lines.push(leftRightLine("  Customer Sign   ", "     Rep Sign     "));
  lines.push(dividerLine("-"));
  lines.push(centerLine("Payment credited to customer ledger."));
  lines.push(centerLine(COMPANY_DETAILS.name));

  const plainText = lines.join("\n");
  const escPos =
    ESC_POS.INIT +
    ESC_POS.ALIGN_LEFT +
    plainText +
    ESC_POS.FEED_3 +
    ESC_POS.PARTIAL_CUT;

  return {
    plainText,
    escPos,
    bytes: encodeEscPosBytes(escPos)
  };
};

// ──────────────────────────────────────────────────────────────────────────────
// 3. MARKET RETURN SLIP — 80mm HTML & ESC/POS
// ──────────────────────────────────────────────────────────────────────────────

const normalizeReturnSlip = (ret: CustomerReturn, options?: ThermalPrintOptions) => {
  const refCode = `RET-${String(ret._id || "").slice(-6).toUpperCase()}`;
  const customerObj =
    typeof ret.customer === "object" && ret.customer !== null ? (ret.customer as any) : null;
  const customerName = customerObj?.name || "Registered Customer";
  const customerPhone = customerObj?.phone || "";
  const repName =
    typeof ret.cashier === "object" && ret.cashier !== null
      ? (ret.cashier as any).name
      : options?.repName || "Sales Rep";
  const tripObj = typeof ret.tripId === "object" && ret.tripId !== null ? (ret.tripId as any) : null;
  const tripRoute = tripObj?.route || options?.routeName || "";
  const orderNo =
    ret.orderNo ||
    (typeof ret.orderId === "object" && ret.orderId !== null ? (ret.orderId as any).orderNo : "");

  const sourceMap: Record<string, string> = {
    direct: "Direct Return",
    booking: "Order Booking",
    delivery: "Order Delivery"
  };
  const sourceLabel = sourceMap[ret.returnSource || "direct"] || "Direct Return";

  const items = (ret.items || []).map((item: any) => {
    const qty = Number(item.quantity || 0);
    const unitPrice = Number(item.returnPrice || 0);
    const lineTotal = Number(
      item.returnTotal !== undefined && item.returnTotal !== null ? item.returnTotal : qty * unitPrice
    );
    const productObj =
      typeof item.productId === "object" && item.productId !== null ? item.productId : null;
    const sellingPrice =
      productObj && Number(productObj.currentSellingPrice) > 0
        ? Number(productObj.currentSellingPrice)
        : null;

    return {
      name: item.itemName || productObj?.displayName || item.itemCode || "Returned Item",
      itemCode: item.itemCode || "-",
      qty,
      unitPrice,
      sellingPrice,
      lineTotal,
      condition: formatConditionLabel(item.condition),
      reason: item.reason || ""
    };
  });

  const totalQty = items.reduce((sum, i) => sum + i.qty, 0);
  const totalValue = Number(
    ret.returnTotal || items.reduce((sum, i) => sum + i.lineTotal, 0)
  );

  return {
    refCode,
    invoiceNo: ret.invoiceNo || "-",
    orderNo,
    createdAt: formatDateTime(ret.createdAt),
    customerName,
    customerPhone,
    repName,
    tripRoute,
    sourceLabel,
    items,
    totalQty,
    totalValue
  };
};

export const generateThermalReturnHtml = (
  ret: CustomerReturn,
  options?: ThermalPrintOptions
): string => {
  const data = normalizeReturnSlip(ret, options);

  const itemsHtml = data.items
    .map((item) => {
      const refPart =
        item.sellingPrice !== null ? ` (Ref: ${formatMoney(item.sellingPrice)})` : "";
      return `
        <div class="item-entry">
          <div class="item-line1">${escapeHtml(item.name)} [${escapeHtml(item.condition)}]</div>
          <div class="item-line2">
            <span class="item-calc">${item.qty} × ${formatMoney(item.unitPrice)}${escapeHtml(refPart)}</span>
            <span class="item-amt">= ${formatMoney(item.lineTotal)}</span>
          </div>
          ${
            item.reason
              ? `<div style="font-size: 9px; margin-top: 1px;">Reason: ${escapeHtml(item.reason)}</div>`
              : ""
          }
        </div>
      `;
    })
    .join("");

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>MARKET RETURN SLIP - ${escapeHtml(data.refCode)}</title>
  <style>${getThermalBaseStyles()}</style>
</head>
<body>
  <div class="receipt">
    <div class="center">
      <div class="brand-name">${escapeHtml(COMPANY_DETAILS.name)}</div>
      <div class="brand-sub">${escapeHtml(COMPANY_DETAILS.address)}</div>
      <div class="brand-sub">Tel: ${escapeHtml(COMPANY_DETAILS.tel)}</div>
      <div class="doc-title">MARKET RETURN SLIP</div>
    </div>

    <div class="meta-block">
      <div class="kv-row">
        <span class="kv-label">Return Ref:</span>
        <span class="kv-val" style="font-weight: 900;">${escapeHtml(data.refCode)}</span>
      </div>
      <div class="kv-row">
        <span class="kv-label">Invoice Ref:</span>
        <span class="kv-val">${escapeHtml(data.invoiceNo)}</span>
      </div>
      ${
        data.orderNo
          ? `<div class="kv-row"><span class="kv-label">Order No:</span><span class="kv-val">${escapeHtml(data.orderNo)}</span></div>`
          : ""
      }
      <div class="kv-row">
        <span class="kv-label">Source:</span>
        <span class="kv-val">${escapeHtml(data.sourceLabel)}</span>
      </div>
      <div class="kv-row">
        <span class="kv-label">Date:</span>
        <span class="kv-val">${escapeHtml(data.createdAt)}</span>
      </div>
      <div class="kv-row">
        <span class="kv-label">Customer:</span>
        <span class="kv-val" style="font-weight: 800;">${escapeHtml(data.customerName)}</span>
      </div>
      ${
        data.customerPhone
          ? `<div class="kv-row"><span class="kv-label">Phone:</span><span class="kv-val">${escapeHtml(data.customerPhone)}</span></div>`
          : ""
      }
      ${
        data.tripRoute
          ? `<div class="kv-row"><span class="kv-label">Route:</span><span class="kv-val">${escapeHtml(data.tripRoute)}</span></div>`
          : ""
      }
      <div class="kv-row">
        <span class="kv-label">Collected By:</span>
        <span class="kv-val">${escapeHtml(data.repName)}</span>
      </div>
    </div>

    <div class="sep-solid"></div>
    <div class="section-head">Returned Items</div>
    ${itemsHtml}
    <div class="sep-solid"></div>

    <div class="totals-block">
      <div class="tot-row">
        <span>Total Returned Units</span>
        <span>${data.totalQty}</span>
      </div>
      <div class="tot-row tot-grand">
        <span>RETURN CREDIT</span>
        <span>Rs. ${formatMoney(data.totalValue)}</span>
      </div>
    </div>

    <div class="signatures">
      <div class="sig-col">
        <div class="sig-line"></div>
        <div class="sig-label">Customer Sign</div>
      </div>
      <div class="sig-col">
        <div class="sig-line"></div>
        <div class="sig-label">Rep Sign</div>
      </div>
    </div>

    <div class="footer-note">
      Subject to warehouse inspection.<br />
      ${escapeHtml(COMPANY_DETAILS.name)}
    </div>
  </div>
</body>
</html>`;
};

export const formatThermalReturnEscPos = (
  ret: CustomerReturn,
  options?: ThermalPrintOptions
): { plainText: string; escPos: string; bytes: Uint8Array } => {
  const data = normalizeReturnSlip(ret, options);
  const lines: string[] = [];

  lines.push(centerLine(COMPANY_DETAILS.name));
  lines.push(centerLine(COMPANY_DETAILS.address));
  lines.push(centerLine(`Tel: ${COMPANY_DETAILS.tel}`));
  lines.push(dividerLine("="));
  lines.push(centerLine("MARKET RETURN SLIP"));
  lines.push(dividerLine("-"));

  lines.push(leftRightLine("Return Ref:", data.refCode));
  lines.push(leftRightLine("Invoice Ref:", data.invoiceNo));
  if (data.orderNo) lines.push(leftRightLine("Order No:", data.orderNo));
  lines.push(leftRightLine("Source:", data.sourceLabel));
  lines.push(leftRightLine("Date:", data.createdAt));
  lines.push(leftRightLine("Customer:", data.customerName));
  if (data.customerPhone) lines.push(leftRightLine("Phone:", data.customerPhone));
  if (data.tripRoute) lines.push(leftRightLine("Route:", data.tripRoute));
  lines.push(leftRightLine("Collected By:", data.repName));

  lines.push(dividerLine("="));
  lines.push("RETURNED ITEMS");
  lines.push(dividerLine("-"));

  for (const item of data.items) {
    for (const nameLine of wrapText(`${item.name} [${item.condition}]`)) {
      lines.push(nameLine);
    }
    const refPart =
      item.sellingPrice !== null ? ` (Ref:${formatMoney(item.sellingPrice)})` : "";
    lines.push(
      leftRightLine(
        `  ${item.qty} x ${formatMoney(item.unitPrice)}${refPart}`,
        `= ${formatMoney(item.lineTotal)}`
      )
    );
    if (item.reason) {
      for (const rLine of wrapText(`  Reason: ${item.reason}`)) {
        lines.push(rLine);
      }
    }
  }

  lines.push(dividerLine("="));
  lines.push(leftRightLine("Total Units", String(data.totalQty)));
  lines.push(leftRightLine("RETURN CREDIT", `Rs. ${formatMoney(data.totalValue)}`));
  lines.push(dividerLine("="));

  lines.push("");
  lines.push("");
  lines.push(leftRightLine("..................", ".................."));
  lines.push(leftRightLine("  Customer Sign   ", "     Rep Sign     "));
  lines.push(dividerLine("-"));
  lines.push(centerLine("Subject to warehouse inspection."));
  lines.push(centerLine(COMPANY_DETAILS.name));

  const plainText = lines.join("\n");
  const escPos =
    ESC_POS.INIT +
    ESC_POS.ALIGN_LEFT +
    plainText +
    ESC_POS.FEED_3 +
    ESC_POS.PARTIAL_CUT;

  return {
    plainText,
    escPos,
    bytes: encodeEscPosBytes(escPos)
  };
};

// ──────────────────────────────────────────────────────────────────────────────
// Native Print & PDF Share Execution Helpers
// ──────────────────────────────────────────────────────────────────────────────

export const printThermalInvoice = async (
  doc: Sale | Order,
  options?: ThermalPrintOptions
): Promise<SafePrintResult> => {
  const html = generateThermalInvoiceHtml(doc, options);
  const docNo = "invoiceNo" in doc ? doc.invoiceNo : (doc as Order).orderNo || "Receipt";
  return await safePrintHtml({
    html,
    width: THERMAL_80MM_WIDTH_PT,
    fallbackFilename: `JSP_80mm_${docNo}`,
    fallbackDialogTitle: `Print 80mm Receipt - ${docNo}`
  });
};

export const printThermalPayment = async (
  payment: Payment,
  options?: ThermalPrintOptions
): Promise<SafePrintResult> => {
  const html = generateThermalPaymentHtml(payment, options);
  const refNo = payment.paymentNo || "Payment";
  return await safePrintHtml({
    html,
    width: THERMAL_80MM_WIDTH_PT,
    fallbackFilename: `JSP_80mm_${refNo}`,
    fallbackDialogTitle: `Print 80mm Payment Receipt - ${refNo}`
  });
};

export const printThermalReturn = async (
  ret: CustomerReturn,
  options?: ThermalPrintOptions
): Promise<SafePrintResult> => {
  const html = generateThermalReturnHtml(ret, options);
  const refNo = ret.invoiceNo || ret.orderNo || ret._id?.slice(-6) || "Return";
  return await safePrintHtml({
    html,
    width: THERMAL_80MM_WIDTH_PT,
    fallbackFilename: `JSP_80mm_Return_${refNo}`,
    fallbackDialogTitle: `Print 80mm Return Slip - ${refNo}`
  });
};

const resolveSafeDir = (): string | null => {
  try {
    if (FileSystem.documentDirectory) return FileSystem.documentDirectory;
    if (FileSystem.cacheDirectory) return FileSystem.cacheDirectory;
    if (Paths?.document?.uri) return Paths.document.uri;
    if (Paths?.cache?.uri) return Paths.cache.uri;
  } catch {
    // fallback below
  }
  return null;
};

const shareHtmlAsPdf = async (
  html: string,
  filenameBase: string,
  dialogTitle: string,
  pageWidth = 595,
  pageHeight = 842
): Promise<void> => {
  await runExclusivePrintTask(async () => {
    let isAvailable = false;
    try {
      isAvailable = await Sharing.isAvailableAsync();
    } catch {
      isAvailable = true;
    }
    if (!isAvailable) {
      throw new Error("Sharing is not available on this device.");
    }

    const result = await Print.printToFileAsync({
      html,
      width: pageWidth,
      height: pageHeight,
      base64: true
    });

    let finalUri = result.uri;
    const safeDir = resolveSafeDir();
    if (safeDir && result.base64) {
      const cleanName = filenameBase.replace(/[^a-zA-Z0-9_-]/g, "_");
      const targetUri = `${safeDir.replace(/\/*$/, "")}/${cleanName}.pdf`;
      try {
        const info = await FileSystem.getInfoAsync(targetUri);
        if (info.exists) {
          await FileSystem.deleteAsync(targetUri, { idempotent: true });
        }
        await FileSystem.writeAsStringAsync(targetUri, result.base64, {
          encoding: FileSystem.EncodingType.Base64
        });
        finalUri = targetUri;
      } catch {
        finalUri = result.uri;
      }
    }

    const shareableUri = finalUri.startsWith("file://") ? finalUri : `file://${finalUri}`;
    try {
      await Sharing.shareAsync(shareableUri, {
        mimeType: "application/pdf",
        dialogTitle,
        UTI: "com.adobe.pdf"
      });
    } catch (err: any) {
      const msg = String(err?.message || "").toLowerCase();
      if (
        msg.includes("canceled") ||
        msg.includes("cancelled") ||
        msg.includes("dismissed") ||
        msg.includes("user did not share") ||
        msg.includes("abort")
      ) {
        return;
      }
      throw err;
    }
  });
};

/**
 * Generates and shares an A4/Half-A4 PDF for a Payment Receipt (for WhatsApp / Email sharing).
 */
export const sharePaymentReceiptPdf = async (
  payment: Payment,
  options?: ThermalPrintOptions
): Promise<void> => {
  const data = normalizePayment(payment, options);
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <style>
    @page { size: A4 portrait; margin: 12mm; }
    * { box-sizing: border-box; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif; color: #0f172a; margin: 0; font-size: 12px; }
    .card { border: 1.5px solid #0f172a; padding: 16px; }
    .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 1.5px solid #0f172a; padding-bottom: 10px; margin-bottom: 12px; }
    .brand { font-size: 18px; font-weight: 900; color: #0f766e; }
    .sub { font-size: 10px; color: #475569; margin-top: 2px; }
    .badge { font-size: 13px; font-weight: 900; color: #0f172a; text-transform: uppercase; text-align: right; }
    .ref { font-family: monospace; font-size: 12px; font-weight: 800; color: #0f766e; margin-top: 3px; }
    .grid { display: flex; justify-content: space-between; gap: 16px; margin-bottom: 12px; }
    .box { flex: 1; border: 1px solid #cbd5e1; padding: 10px; border-radius: 4px; }
    .row { display: flex; justify-content: space-between; margin-bottom: 4px; }
    .lbl { color: #475569; font-weight: 700; }
    .val { font-weight: 700; color: #0f172a; }
    .amount-box { background: #f0fdfa; border: 1.5px solid #0f766e; padding: 12px; display: flex; justify-content: space-between; align-items: center; margin: 12px 0; }
    .amount-lbl { font-size: 12px; font-weight: 800; color: #0f766e; text-transform: uppercase; }
    .amount-val { font-size: 18px; font-weight: 900; color: #0f766e; font-family: monospace; }
    table { width: 100%; border-collapse: collapse; margin-top: 8px; }
    th, td { border: 1px solid #cbd5e1; padding: 6px 8px; font-size: 11px; }
    th { background: #f1f5f9; text-align: left; font-weight: 800; text-transform: uppercase; }
    .sigs { display: flex; justify-content: space-between; margin-top: 40px; padding: 0 20px; }
    .sig { width: 200px; text-align: center; }
    .sig-line { border-top: 1px dotted #000; margin-bottom: 4px; }
  </style>
</head>
<body>
  <div class="card">
    <div class="header">
      <div>
        <div class="brand">${escapeHtml(COMPANY_DETAILS.name)}</div>
        <div class="sub">${escapeHtml(COMPANY_DETAILS.address)} • Tel: ${escapeHtml(COMPANY_DETAILS.tel)}</div>
      </div>
      <div>
        <div class="badge">Payment Receipt</div>
        <div class="ref">${escapeHtml(data.paymentNo)}</div>
      </div>
    </div>
    <div class="grid">
      <div class="box">
        <div class="row"><span class="lbl">Customer:</span><span class="val">${escapeHtml(data.customerName)}</span></div>
        ${data.customerPhone ? `<div class="row"><span class="lbl">Phone:</span><span class="val">${escapeHtml(data.customerPhone)}</span></div>` : ""}
        ${data.tripRoute ? `<div class="row"><span class="lbl">Route:</span><span class="val">${escapeHtml(data.tripRoute)}</span></div>` : ""}
      </div>
      <div class="box">
        <div class="row"><span class="lbl">Date:</span><span class="val">${escapeHtml(data.createdAt)}</span></div>
        <div class="row"><span class="lbl">Collected By:</span><span class="val">${escapeHtml(data.repName)}</span></div>
        <div class="row"><span class="lbl">Payment Mode:</span><span class="val">${escapeHtml(formatPaymentMethodLabel(data.paymentMethod))}</span></div>
      </div>
    </div>
    ${
      data.isCheque
        ? `<div class="box" style="margin-bottom: 10px;">
            <div class="row"><span class="lbl">Bank:</span><span class="val">${escapeHtml(data.chequeBank)}</span></div>
            <div class="row"><span class="lbl">Cheque No:</span><span class="val" style="font-family: monospace;">${escapeHtml(data.chequeNo)}</span></div>
            <div class="row"><span class="lbl">Cheque Date:</span><span class="val">${escapeHtml(data.chequeDate)}</span></div>
            <div class="row"><span class="lbl">Status:</span><span class="val">${escapeHtml(data.chequeStatus)}</span></div>
          </div>`
        : ""
    }
    <div class="amount-box">
      <span class="amount-lbl">Total Amount Received</span>
      <span class="amount-val">Rs. ${formatMoney(data.amount)}</span>
    </div>
    ${
      data.allocations.length > 0
        ? `<table>
            <thead><tr><th>Allocated Invoice</th><th style="text-align: right;">Amount (Rs.)</th></tr></thead>
            <tbody>
              ${data.allocations
                .map(
                  (a) =>
                    `<tr><td style="font-family: monospace; font-weight: 700;">${escapeHtml(a.invoiceNo)}</td><td style="text-align: right; font-family: monospace; font-weight: 700;">${formatMoney(a.allocatedAmount)}</td></tr>`
                )
                .join("")}
            </tbody>
          </table>`
        : ""
    }
    <div class="sigs">
      <div class="sig"><div class="sig-line"></div><strong>Customer Signature</strong></div>
      <div class="sig"><div class="sig-line"></div><strong>Rep Signature (${escapeHtml(data.repName)})</strong></div>
    </div>
  </div>
</body>
</html>`;

  await shareHtmlAsPdf(
    html,
    `JSP_Payment_${data.paymentNo}`,
    `Share JSP Distributors Payment Receipt - ${data.paymentNo}`
  );
};

/**
 * Generates and shares an A4/Half-A4 PDF for a Market Return Slip (for WhatsApp / Email sharing).
 */
export const shareReturnSlipPdf = async (
  ret: CustomerReturn,
  options?: ThermalPrintOptions
): Promise<void> => {
  const data = normalizeReturnSlip(ret, options);
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <style>
    @page { size: A4 portrait; margin: 12mm; }
    * { box-sizing: border-box; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif; color: #0f172a; margin: 0; font-size: 12px; }
    .card { border: 1.5px solid #0f172a; padding: 16px; }
    .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 1.5px solid #0f172a; padding-bottom: 10px; margin-bottom: 12px; }
    .brand { font-size: 18px; font-weight: 900; color: #0f766e; }
    .sub { font-size: 10px; color: #475569; margin-top: 2px; }
    .badge { font-size: 13px; font-weight: 900; color: #b91c1c; text-transform: uppercase; text-align: right; }
    .ref { font-family: monospace; font-size: 12px; font-weight: 800; color: #0f172a; margin-top: 3px; }
    .grid { display: flex; justify-content: space-between; gap: 16px; margin-bottom: 12px; }
    .box { flex: 1; border: 1px solid #cbd5e1; padding: 10px; border-radius: 4px; }
    .row { display: flex; justify-content: space-between; margin-bottom: 4px; }
    .lbl { color: #475569; font-weight: 700; }
    .val { font-weight: 700; color: #0f172a; }
    table { width: 100%; border-collapse: collapse; margin-top: 8px; }
    th, td { border: 1px solid #0f172a; padding: 6px 8px; font-size: 11px; }
    th { background: #f1f5f9; text-align: left; font-weight: 800; text-transform: uppercase; }
    .total-box { background: #fef2f2; border: 1.5px solid #b91c1c; padding: 10px 12px; display: flex; justify-content: space-between; align-items: center; margin-top: 12px; }
    .sigs { display: flex; justify-content: space-between; margin-top: 40px; padding: 0 20px; }
    .sig { width: 200px; text-align: center; }
    .sig-line { border-top: 1px dotted #000; margin-bottom: 4px; }
  </style>
</head>
<body>
  <div class="card">
    <div class="header">
      <div>
        <div class="brand">${escapeHtml(COMPANY_DETAILS.name)}</div>
        <div class="sub">${escapeHtml(COMPANY_DETAILS.address)} • Tel: ${escapeHtml(COMPANY_DETAILS.tel)}</div>
      </div>
      <div>
        <div class="badge">Market Return Slip</div>
        <div class="ref">${escapeHtml(data.refCode)}</div>
      </div>
    </div>
    <div class="grid">
      <div class="box">
        <div class="row"><span class="lbl">Customer:</span><span class="val">${escapeHtml(data.customerName)}</span></div>
        ${data.customerPhone ? `<div class="row"><span class="lbl">Phone:</span><span class="val">${escapeHtml(data.customerPhone)}</span></div>` : ""}
        ${data.tripRoute ? `<div class="row"><span class="lbl">Route:</span><span class="val">${escapeHtml(data.tripRoute)}</span></div>` : ""}
      </div>
      <div class="box">
        <div class="row"><span class="lbl">Invoice Ref:</span><span class="val" style="font-family: monospace;">${escapeHtml(data.invoiceNo)}</span></div>
        ${data.orderNo ? `<div class="row"><span class="lbl">Order No:</span><span class="val" style="font-family: monospace;">${escapeHtml(data.orderNo)}</span></div>` : ""}
        <div class="row"><span class="lbl">Date:</span><span class="val">${escapeHtml(data.createdAt)}</span></div>
        <div class="row"><span class="lbl">Collected By:</span><span class="val">${escapeHtml(data.repName)}</span></div>
      </div>
    </div>
    <table>
      <thead>
        <tr>
          <th>Product</th>
          <th style="text-align: center;">Condition</th>
          <th style="text-align: center;">Qty</th>
          <th style="text-align: right;">Rate (Rs.)</th>
          <th style="text-align: right;">Amount (Rs.)</th>
        </tr>
      </thead>
      <tbody>
        ${data.items
          .map(
            (i) => `
          <tr>
            <td><strong>${escapeHtml(i.name)}</strong>${i.reason ? `<div style="font-size: 10px; color: #475569;">${escapeHtml(i.reason)}</div>` : ""}</td>
            <td style="text-align: center; font-weight: 700;">${escapeHtml(i.condition)}</td>
            <td style="text-align: center; font-family: monospace; font-weight: 700;">${i.qty}</td>
            <td style="text-align: right; font-family: monospace;">${formatMoney(i.unitPrice)}</td>
            <td style="text-align: right; font-family: monospace; font-weight: 800;">${formatMoney(i.lineTotal)}</td>
          </tr>
        `
          )
          .join("")}
      </tbody>
    </table>
    <div class="total-box">
      <strong style="color: #991b1b; text-transform: uppercase;">Total Return Credit (${data.totalQty} units)</strong>
      <strong style="color: #b91c1c; font-size: 16px; font-family: monospace;">Rs. ${formatMoney(data.totalValue)}</strong>
    </div>
    <div class="sigs">
      <div class="sig"><div class="sig-line"></div><strong>Customer Signature</strong></div>
      <div class="sig"><div class="sig-line"></div><strong>Rep Signature (${escapeHtml(data.repName)})</strong></div>
    </div>
  </div>
</body>
</html>`;

  await shareHtmlAsPdf(
    html,
    `JSP_Return_${data.refCode}`,
    `Share JSP Distributors Return Slip - ${data.refCode}`
  );
};
