// A pub's operator photographs a supplier invoice and we PROPOSE its cost lines.
//
//   POST multipart { venueId, photo }  -> 200 { proposals }
//
// A read writes nothing and keeps nothing: the photo is resized in memory, read
// once and dropped. The operator checks each line, then POST /api/business/costs
// saves what they confirmed.
//
// ORDER, cheapest refusal first: the account and its minute budget, the keyless
// line, the body, the pub, the account's hour, and only then the
// deployment-wide paid ceiling (`invoice-read`) and the model.

import { publicApiError } from "@/lib/apiError";
import { jsonNoStore } from "@/lib/apiResponses";
import { BOARD_READ_KEYLESS_CODE } from "@/lib/boardRead";
import { boundedFormData } from "@/lib/boundedRequest.server";
import { businessCaller, operatedPub } from "@/lib/businessAccess.server";
import { invoiceReaderKeyed, readInvoicePhoto } from "@/lib/invoiceRead.server";
import { paidSpendBudgetRefusal } from "@/lib/paidSpendBudget.server";
import { isLimited } from "@/lib/pintDrops";
import { INVOICE_UNREADABLE_LINE } from "@/lib/pubCosts";
import { assertServerEnv } from "@/lib/serverEnv";
import { UPLOAD_FIELDS_ALLOWANCE_BYTES, UPLOAD_PHOTO_MAX_BYTES } from "@/lib/uploadBodyLimit";
import { prepareUploadedImage } from "@/lib/uploadedImage.server";

assertServerEnv();

export const runtime = "nodejs";

const HOUR_MS = 60 * 60 * 1000;
/** Reads one account may ask for in an hour. A delivery day is a handful of invoices. */
const INVOICE_READ_ACCOUNT_LIMIT = 20;
/** Long edge of the JPEG the model sees, the same as a board photo. */
const INVOICE_PHOTO_BOX = 1600;

class InvoicePhotoError extends Error {
  constructor(public readonly code: string, message: string) {
    super(message);
  }
}

function keyless(): Response {
  return publicApiError("Invoice reading is switched off just now. Type the cost in.", BOARD_READ_KEYLESS_CODE, 503);
}

/** One venue id and one photo, nothing else. */
async function parseBody(request: Request): Promise<{ venueId: string; photo: File } | null> {
  if (!(request.headers.get("content-type") ?? "").toLowerCase().startsWith("multipart/form-data")) return null;
  try {
    const form = await boundedFormData(request, UPLOAD_PHOTO_MAX_BYTES + UPLOAD_FIELDS_ALLOWANCE_BYTES);
    if ([...form.keys()].some((key) => key !== "venueId" && key !== "photo")) return null;
    const ids = form.getAll("venueId");
    const photos = form.getAll("photo");
    if (ids.length !== 1 || typeof ids[0] !== "string" || photos.length !== 1 || !(photos[0] instanceof File)) return null;
    return { venueId: ids[0], photo: photos[0] };
  } catch {
    return null;
  }
}

export async function POST(request: Request): Promise<Response> {
  const caller = await businessCaller(request, "business-invoice-read", 6, { failClosed: true });
  if (!caller.ok) return caller.response;
  if (!invoiceReaderKeyed()) return keyless();

  const body = await parseBody(request);
  if (!body) return publicApiError("Send one photo of the invoice.", "MALFORMED_REQUEST", 400);
  const pub = await operatedPub(caller.accountId, body.venueId);
  if (!pub.ok) return pub.response;

  const hourKey = `business-invoice-read-hour:${caller.accountId}`;
  if (await isLimited(hourKey, hourKey, INVOICE_READ_ACCOUNT_LIMIT, HOUR_MS, { failClosed: true })) {
    return publicApiError("Too many invoice photos. Try again in an hour.", "RATE_LIMITED", 429, { retryable: true });
  }

  let prepared;
  try {
    prepared = await prepareUploadedImage(body.photo, {
      outputWidth: INVOICE_PHOTO_BOX,
      outputHeight: INVOICE_PHOTO_BOX,
      noun: "An invoice photo",
      maxBytes: UPLOAD_PHOTO_MAX_BYTES,
      fail: (code, message) => new InvoicePhotoError(code, message),
    });
  } catch (error) {
    if (error instanceof InvoicePhotoError) {
      return publicApiError(error.message, error.code, error.code === "TOO_LARGE" ? 413 : 400);
    }
    return publicApiError("That photo could not be read. Choose another.", "PROCESSING_FAILED", 400);
  }

  // The deployment-wide ceiling, last of all, so only a read that will reach the model spends from it.
  const refusal = await paidSpendBudgetRefusal("invoice-read");
  if (refusal) return refusal;

  const read = await readInvoicePhoto(prepared.bytes);
  if (read.status === "keyless") return keyless();
  if (read.status === "failed") return publicApiError(INVOICE_UNREADABLE_LINE, "INVOICE_READ_FAILED", 503, { retryable: true });
  return jsonNoStore({ proposals: read.proposals });
}
