import type { PintDropsState } from "@/components/map/usePintDrops";
import { PhotoChoice } from "@/components/map/PhotoChoice";
import { BILL_READY_LINE, RECEIPT_OPTIONAL_LINE } from "@/lib/pintDropReceipt";

type SpillReceiptStepProps = {
  receiptPhoto: PintDropsState["receiptPhoto"];
  pickPhoto: PintDropsState["pickPhoto"];
  removePhoto: PintDropsState["removePhoto"];
  setDropMsg: PintDropsState["setDropMsg"];
};

/**
 * THE BILL, directly under the price it backs.
 *
 * NOT behind the extras disclosure: the pint photo, the selfie, the story and
 * the tags live behind "Add a photo or story", and this is the one photo that
 * is evidence about the FIGURE. Since captain decision 9 (1 Nov 2026) it is
 * OPTIONAL: a price sent without it lands as "not checked" on the pub's sheet
 * and reaches the map through a second drinker. So the step makes its offer in
 * ONE line (`RECEIPT_OPTIONAL_LINE`, lib/pintDropReceipt.ts), never blocks Log
 * it, and never asks twice.
 *
 * Rendered only while the composer holds a price. A note, a memory or a photo
 * of the pub claims nothing a reader has to check, and is offered nothing.
 *
 * Once the bill is in, it prints as a small square beside its name rather than
 * a wide crop. A bill is a tall strip of paper, so a full-width thumbnail is
 * mostly the table it was photographed on, and the price step below it is what
 * the drinker still has to reach.
 */
export function SpillReceiptStep({
  receiptPhoto,
  pickPhoto,
  removePhoto,
  setDropMsg,
}: SpillReceiptStepProps) {
  return (
    <PhotoChoice
      subject="the bill"
      why={RECEIPT_OPTIONAL_LINE}
      ready={receiptPhoto ? BILL_READY_LINE : null}
      previewUrl={receiptPhoto?.previewUrl}
      testId="spill-receipt-step"
      onPhoto={(file) => pickPhoto("receipt", file, null)}
      onRemove={() => removePhoto("receipt")}
      onProblem={(text) => setDropMsg({ ok: false, text })}
    />
  );
}
