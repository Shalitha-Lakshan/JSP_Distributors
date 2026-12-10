import { formatLKR } from "./formatters";

export interface ParsedCreditLimitError {
  isCreditLimitError: boolean;
  creditLimit?: number;
  outstandingBalance?: number;
  availableCredit?: number;
  requestedCredit?: number;
  message: string;
  alertMessage: string;
}

/**
 * Extracts structured credit-limit rejection details from backend HTTP 400 errors.
 */
export function parseCreditLimitError(err: any): ParsedCreditLimitError {
  const payload = err?.data || err?.originalError?.response?.data || err?.response?.data || {};
  const rawMessage =
    payload?.message || err?.message || "Customer credit limit exceeded for this transaction.";

  const hasStructuredFields =
    payload?.creditLimit !== undefined || payload?.availableCredit !== undefined;
  const mentionsCreditLimit = String(rawMessage).toLowerCase().includes("credit limit");

  const isCreditLimitError = Boolean(hasStructuredFields || mentionsCreditLimit);

  const creditLimit =
    payload?.creditLimit !== undefined ? Number(payload.creditLimit) : undefined;
  const outstandingBalance =
    payload?.outstandingBalance !== undefined ? Number(payload.outstandingBalance) : undefined;
  const availableCredit =
    payload?.availableCredit !== undefined ? Number(payload.availableCredit) : undefined;
  const requestedCredit =
    payload?.requestedCredit !== undefined ? Number(payload.requestedCredit) : undefined;

  let alertMessage = rawMessage;
  if (isCreditLimitError && (availableCredit !== undefined || creditLimit !== undefined)) {
    const lines: string[] = [
      "This transaction exceeds the customer's approved credit limit."
    ];
    if (creditLimit !== undefined && !isNaN(creditLimit)) {
      lines.push(`• Credit Limit: ${formatLKR(creditLimit)}`);
    }
    if (outstandingBalance !== undefined && !isNaN(outstandingBalance)) {
      lines.push(`• Current Outstanding: ${formatLKR(outstandingBalance)}`);
    }
    if (availableCredit !== undefined && !isNaN(availableCredit)) {
      lines.push(`• Available Credit: ${formatLKR(availableCredit)}`);
    }
    if (requestedCredit !== undefined && !isNaN(requestedCredit)) {
      lines.push(`• Requested Credit: ${formatLKR(requestedCredit)}`);
    }
    lines.push("\nPlease collect more payment upfront or reduce the bill amount.");
    alertMessage = lines.join("\n");
  }

  return {
    isCreditLimitError,
    creditLimit,
    outstandingBalance,
    availableCredit,
    requestedCredit,
    message: rawMessage,
    alertMessage
  };
}

