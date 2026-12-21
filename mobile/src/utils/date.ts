/**
 * Local date formatting helpers (Sri Lanka / device local calendar date).
 * Avoids `toISOString().split("T")[0]` which converts to UTC and shifts the date
 * backward between 00:00 and 05:29 Sri Lanka Standard Time (+05:30).
 */
export function getLocalDateString(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function getLocalMonthString(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  return `${y}-${m}`;
}

