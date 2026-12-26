"use client";

import { useEffect, useRef, useState } from "react";

import { drawPlanReceipt } from "@/components/plan/planReceiptCanvas";
import { Button } from "@/components/ui/button";
import { planReceipt, type PlanReceipt as Receipt } from "@/lib/planReceipt";
import { siteOrigin } from "@/lib/siteUrl";

import "./planReceipt.css";

type Shot = { url: string; blob: Blob; receipt: Receipt };

function fileName(title: string): string {
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return `${slug || "plan"}-receipt.png`;
}

function canvasBlob(canvas: HTMLCanvasElement): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
}

type ReceiptInput = {
  title: string;
  drinkName: string;
  stops: readonly { venueName: string; venueId?: string }[];
  prices: readonly (number | null)[];
};

/**
 * Get the receipt: the made plan as a till receipt image to share. It shares
 * through the Web Share API with the file, falls back to a download, and says
 * so when the reader cancels. A receipt goes to public places, so it carries
 * the site and never a plan or invite link. A made receipt is dropped when the
 * route or its prices change.
 */
export default function PlanReceipt(input: ReceiptInput) {
  const key = JSON.stringify([input.title, input.drinkName, input.stops.map((stop) => [stop.venueId, stop.venueName]), input.prices]);
  return <ReceiptOffer key={key} {...input} />;
}

function ReceiptOffer({ title, drinkName, stops, prices }: ReceiptInput) {
  const [shot, setShot] = useState<Shot | null>(null);
  const [status, setStatus] = useState("");
  const shotRef = useRef<Shot | null>(null);
  useEffect(() => () => { if (shotRef.current) URL.revokeObjectURL(shotRef.current.url); }, []);

  async function open() {
    const receipt = planReceipt({ title, drinkName, stops, prices, site: siteOrigin(window.location.href) ?? window.location.origin });
    const font = getComputedStyle(document.documentElement).getPropertyValue("--font-display").trim() || "sans-serif";
    await document.fonts?.ready;
    const canvas = drawPlanReceipt(receipt, font);
    const blob = canvas ? await canvasBlob(canvas) : null;
    if (!blob) {
      setStatus("The receipt could not be made on this device.");
      return;
    }
    if (shotRef.current) URL.revokeObjectURL(shotRef.current.url);
    shotRef.current = { url: URL.createObjectURL(blob), blob, receipt };
    setShot(shotRef.current);
    setStatus("");
  }

  function save(current: Shot) {
    const link = document.createElement("a");
    link.href = current.url;
    link.download = fileName(current.receipt.title);
    link.click();
    setStatus("Receipt saved");
  }

  async function share(current: Shot) {
    const { receipt } = current;
    const file = new File([current.blob], fileName(receipt.title), { type: "image/png" });
    const data: ShareData = { files: [file], title: receipt.title, text: `${receipt.summary} Planned on Pubmaxx.`, url: receipt.site };
    // File support is asked on its own: a share sheet that takes text can still drop the image.
    if (!navigator.canShare?.({ files: [file] })) {
      save(current);
      return;
    }
    try {
      await navigator.share(data);
      setStatus("Receipt shared");
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") setStatus("Not shared");
      else save(current);
    }
  }

  return (
    <section className="planReceipt" aria-label="Round receipt">
      {shot ? (
        <>
          <img className="planReceipt__image" src={shot.url} alt={`Receipt for ${shot.receipt.summary}`} />
          <div className="planReceipt__actions">
            <Button type="button" onClick={() => void share(shot)}>Share it</Button>
            <Button type="button" variant="secondary" onClick={() => save(shot)}>Save image</Button>
          </div>
        </>
      ) : (
        <Button type="button" variant="secondary" onClick={() => void open()}>Get the receipt</Button>
      )}
      <p className="planReceipt__status" role="status" aria-live="polite">{status}</p>
    </section>
  );
}
