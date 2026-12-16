"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { BRAND_NAME } from "@/lib/brandNaming";
import { isNativeApp } from "@/lib/nativePlatform";
import type { SignTrail } from "@/lib/signTrails.server";
import { shareNativePostcard } from "@/lib/nativeShare";

const ink = "#0b352f";
const paper = "#fff1cf";
const honey = "#ffbd48";
const red = "#ac3825";
const fileName = "pub-sign-safari.png";
const title = "The Great British Pub Sign Safari";

type Card = { signs: readonly SignTrail["stops"][number]["sign"][]; area: string };

function draw(canvas: HTMLCanvasElement, { signs, area }: Card) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const path = (colour: string, shape: string) => {
    ctx.fillStyle = colour;
    ctx.fill(new Path2D(shape));
  };
  const dot = (x: number, y: number, r: number, colour: string) => {
    ctx.fillStyle = colour;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  };
  const print = (text: string, y: number, font: string, colour: string, maxWidth = 980) => {
    ctx.fillStyle = colour;
    ctx.font = font;
    ctx.fillText(text, 0, y, maxWidth);
  };
  ctx.fillStyle = paper;
  ctx.fillRect(0, 0, 1440, 960);
  ctx.strokeStyle = ink;
  ctx.lineWidth = 5;
  ctx.strokeRect(32, 32, 1376, 896);
  ctx.save();
  ctx.translate(720, 0);
  ctx.textAlign = "center";
  print("T H E   G R E A T   B R I T I S H", 114, "bold 28px sans-serif", red);
  print("Pub Sign Safari", 236, "bold 124px Georgia, serif", ink);
  for (const x of [-565, 565]) {
    ctx.save();
    ctx.translate(x, 186);
    path(red, "M0 -54 Q4 -5 42 0 Q4 5 0 54 Q-4 5 -42 0 Q-4 -5 0 -54");
    ctx.restore();
  }
  ctx.fillStyle = ink;
  ctx.fillRect(-588, 300, 1176, 8);
  for (const [index, word] of signs.entries()) {
    ctx.save();
    ctx.translate((index - 1) * 424, 530);
    for (const x of [-92, 92]) {
      ctx.fillStyle = ink;
      ctx.fillRect(x - 5, -226, 10, 67);
      dot(x, -226, 10, ink);
    }
    path(ink, "M-183 -131 H-140 Q0 -232 140 -131 H183 V162 H153 Q0 267 -153 162 H-183Z");
    ctx.save();
    ctx.scale(0.95, 0.95);
    path(honey, "M-183 -131 H-140 Q0 -232 140 -131 H183 V162 H153 Q0 267 -153 162 H-183Z");
    ctx.scale(0.97, 0.97);
    path(index === 1 ? red : ink, "M-183 -131 H-140 Q0 -232 140 -131 H183 V162 H153 Q0 267 -153 162 H-183Z");
    ctx.restore();
    if (word === "lion") {
      for (let n = 0; n < 14; n++) dot(77 * Math.sin(n * Math.PI / 7), 80 * Math.cos(n * Math.PI / 7) - 5, 33, red);
      for (const x of [-54, 54]) { dot(x, -53, 22, honey); dot(x, -53, 12, ink); }
      path(honey, "M-70 -46 Q0 -107 70 -46 L50 32 Q0 111 -50 32Z");
      for (const x of [-23, 23]) { dot(x, -19, 7, ink); dot(x, 25, 24, paper); }
      path(ink, "M-17 4 H17 L0 22Z");
    } else if (word === "crown") {
      path(honey, "M-121 -58 L-55 -6 L0 -88 L55 -6 L121 -58 L91 47 H-91Z M-90 58H90V80H-90Z");
      for (const x of [-121, 0, 121]) dot(x, x === 0 ? -89 : -59, 13, paper);
      path(red, "M0 -26 L19 3 L0 32 L-19 3Z");
    } else if (word === "bell") {
      dot(0, -85, 17, honey);
      dot(0, 71, 23, paper);
      path(honey, "M-98 57 L-70 9 Q-70 -82 0 -82 Q70 -82 70 9 L98 57Z");
      path(paper, "M-49 4 Q-49 -55 -5 -59 Q-30 -43 -28 4Z");
    } else if (word === "star") {
      path(honey, "M0 -110 30 -42 111 -32 54 22 68 97 0 60 -68 97 -54 22 -111 -32 -30 -42Z");
      path(paper, "M0 -45 11 -7 46 0 11 9 0 43 -11 9 -46 0 -11 -7Z");
    } else if (word === "moon") {
      path(honey, "M29 -99 A101 101 0 1 0 92 42 A90 90 0 0 1 29 -99Z");
      path(paper, "M66 -86 73 -56 103 -49 73 -42 66 -12 59 -42 29 -49 59 -56Z");
    } else {
      path(honey, "M-135 42 H135 L99 76 H-100Z M-4 -103 H4 V39 H-4Z");
      path(paper, "M-14 -88 Q-28 -28 -14 25 H-108Z M16 -69 Q88 -40 105 25 H16Z");
      path(index === 1 ? ink : red, "M2 -107 H88 L66 -90 L88 -76 H2Z");
      for (const x of [-60, 0, 60]) dot(x, 58, 7, ink);
      path(paper, "M-133 93 Q-100 76 -66 93 Q-33 109 0 93 Q33 76 66 93 Q100 109 133 93 Q100 126 66 107 Q33 91 0 107 Q-33 126 -66 107 Q-100 91 -133 107Z");
    }
    print(word.toUpperCase(), 153, "bold 36px Georgia, serif", paper, 270);
    ctx.restore();
  }
  print(`${area} · Three signs spotted`, 826, "italic 55px Georgia, serif", ink);
  print(BRAND_NAME, 888, "bold 32px sans-serif", red);
  ctx.restore();
}

export default function SignPostcard({ signs, area }: Card) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const native = isNativeApp();
  const canShare = typeof navigator !== "undefined" && typeof navigator.share === "function" &&
    typeof navigator.canShare === "function";

  useEffect(() => {
    const node = canvas.current;
    if (!node) return;
    draw(node, { signs, area });
  }, [signs, area]);

  function save() {
    if (!canvas.current) return;
    const link = document.createElement("a");
    link.href = canvas.current.toDataURL("image/png");
    link.download = fileName;
    link.click();
  }

  async function share() {
    if (!canvas.current || busy) return;
    setBusy(true);
    setStatus("");
    try {
      // Keep the file and the share sheet in the same tap, including after the card reopens.
      const png = canvas.current.toDataURL("image/png");
      const encoded = png.slice(png.indexOf(",") + 1);
      if (native) {
        const outcome = await shareNativePostcard(encoded, title);
        if (outcome === "unavailable") setStatus("Couldn’t open sharing. You can still take a screenshot.");
        return;
      }
      const bytes = Uint8Array.from(atob(encoded), (value) => value.charCodeAt(0));
      const image = new File([bytes], fileName, { type: "image/png" });
      if (!navigator.canShare({ files: [image] })) {
        setStatus("This browser can’t share images. Save the postcard instead.");
        return;
      }
      await navigator.share({ files: [image], title });
    } catch (error) {
      if (!(error instanceof DOMException && error.name === "AbortError")) {
        setStatus(native ? "Couldn’t open sharing. You can still take a screenshot." : "Couldn’t share. Save the postcard instead.");
      }
    } finally {
      setBusy(false);
    }
  }

  return <>
    <canvas width={1440} height={960} ref={canvas} role="img" aria-label={`${area} postcard with three signs: ${signs.join(", ")}`} />
    <div className="signSafariActions">
      {!native && <Button type="button" onClick={save}>Save postcard</Button>}
      {(native || canShare) && <Button type="button" disabled={busy} variant={native ? "primary" : "secondary"} onClick={() => void share()}>
        Share postcard
      </Button>}
    </div>
    {status && <p role="status">{status}</p>}
  </>;
}
