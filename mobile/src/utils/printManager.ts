import { Platform } from "react-native";
import * as Print from "expo-print";
import * as Sharing from "expo-sharing";
import * as FileSystem from "expo-file-system/legacy";
import { Paths } from "expo-file-system";

/**
 * Shared module-level concurrency lock for all expo-print operations across the app.
 * Prevents Android's native `Another print request is already in progress` crash on
 * rapid double-taps or overlapping Print / Share-PDF actions.
 */
let isPrinting = false;

export const isPrintInProgress = (): boolean => isPrinting;

const delay = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

export const isPrintBusyError = (err: unknown): boolean => {
  const msg = String((err as any)?.message || err || "").toLowerCase();
  return (
    msg.includes("another print request is already in progress") ||
    msg.includes("print request is already in progress") ||
    msg.includes("already printing")
  );
};

export const isUserCancelledError = (err: unknown): boolean => {
  const msg = String((err as any)?.message || err || "").toLowerCase();
  return (
    msg.includes("canceled") ||
    msg.includes("cancelled") ||
    msg.includes("dismissed") ||
    msg.includes("did not complete") ||
    msg.includes("user did not share") ||
    msg.includes("abort")
  );
};

const resolveSafeDir = (): string | null => {
  try {
    if (FileSystem.documentDirectory) return FileSystem.documentDirectory;
    if (FileSystem.cacheDirectory) return FileSystem.cacheDirectory;
    if (Paths?.document?.uri) return Paths.document.uri;
    if (Paths?.cache?.uri) return Paths.cache.uri;
  } catch {
    // Non-fatal fallback
  }
  return null;
};

const writeAndSharePdf = async (
  html: string,
  filenameBase: string,
  dialogTitle: string,
  width: number,
  height?: number
): Promise<"shared" | "cancelled"> => {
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
    width,
    ...(height ? { height } : {}),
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
    return "shared";
  } catch (err: any) {
    if (isUserCancelledError(err)) {
      return "cancelled";
    }
    throw err;
  }
};

export interface SafePrintHtmlOptions {
  html: string;
  width: number;
  height?: number;
  fallbackFilename?: string;
  fallbackDialogTitle?: string;
}

export type SafePrintResult =
  | { status: "printed" }
  | { status: "shared_fallback" }
  | { status: "cancelled" }
  | { status: "ignored_busy" };

/**
 * Safely triggers `Print.printAsync` with:
 * 1. Module-level `isPrinting` lock (silently ignores concurrent double-taps).
 * 2. User-cancel swallowing (closing the print dialog won't pop up an error alert).
 * 3. Android busy-state recovery: waits briefly and retries once, then falls back
 *    to `Print.printToFileAsync` + `Sharing.shareAsync` (RawBT / Android Print / Share Sheet)
 *    or throws a friendly wait-and-retry message if Android's spooler is still settling.
 */
export const safePrintHtml = async (
  options: SafePrintHtmlOptions
): Promise<SafePrintResult> => {
  if (isPrinting) {
    return { status: "ignored_busy" };
  }

  const {
    html,
    width,
    height,
    fallbackFilename = `JSP_Receipt_${Date.now()}`,
    fallbackDialogTitle = "Print or Share JSP Distributors Receipt"
  } = options;

  const printOpts: Print.PrintOptions = {
    html,
    width,
    ...(height ? { height } : {})
  };

  isPrinting = true;
  try {
    try {
      await Print.printAsync(printOpts);
      return { status: "printed" };
    } catch (err: any) {
      if (isUserCancelledError(err)) {
        return { status: "cancelled" };
      }

      if (Platform.OS === "android" && isPrintBusyError(err)) {
        // Brief pause in case the previous Android print dialog is still settling
        await delay(650);
        try {
          await Print.printAsync(printOpts);
          return { status: "printed" };
        } catch (retryErr: any) {
          if (isUserCancelledError(retryErr)) {
            return { status: "cancelled" };
          }

          if (isPrintBusyError(retryErr)) {
            // Fall back to generating a PDF file and opening Android's share/print sheet (e.g. RawBT)
            try {
              const fallbackOutcome = await writeAndSharePdf(
                html,
                fallbackFilename,
                fallbackDialogTitle,
                width,
                height
              );
              return fallbackOutcome === "cancelled"
                ? { status: "cancelled" }
                : { status: "shared_fallback" };
            } catch (fallbackErr: any) {
              if (isUserCancelledError(fallbackErr)) {
                return { status: "cancelled" };
              }
              throw new Error(
                "A previous print job is still closing on your device. Please wait a couple of seconds and tap Print again."
              );
            }
          }

          throw retryErr;
        }
      }

      if (isPrintBusyError(err)) {
        throw new Error(
          "A previous print dialog is still closing. Please wait a moment and try again."
        );
      }

      throw err;
    }
  } finally {
    isPrinting = false;
  }
};

/**
 * Runs an exclusive `expo-print` PDF export / share workflow under the same module-level lock,
 * ignoring concurrent double-taps cleanly.
 */
export const runExclusivePrintTask = async <T>(
  task: () => Promise<T>
): Promise<{ status: "completed"; result: T } | { status: "ignored_busy" }> => {
  if (isPrinting) {
    return { status: "ignored_busy" };
  }

  isPrinting = true;
  try {
    const result = await task();
    return { status: "completed", result };
  } catch (err: any) {
    if (isPrintBusyError(err)) {
      throw new Error(
        "The printer is still finishing the previous request. Please wait a couple of seconds and try again."
      );
    }
    throw err;
  } finally {
    isPrinting = false;
  }
};

