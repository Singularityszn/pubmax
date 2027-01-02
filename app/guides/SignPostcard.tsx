"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { BRAND_NAME } from "@/lib/brandNaming";
import { canvasFonts, loadCanvasFonts } from "@/lib/canvasFonts";
import { isNativeApp } from "@/lib/nativePlatform";
import type { SignTrail } from "@/lib/signTrails.server";
import { shareNativePostcard } from "@/lib/nativeShare";

const ink = "#0b352f";
const paper = "#fff1cf";
const honey = "#ffbd48";
const red = "#ac3825";
const fileName = "pub-sign-safari.png";
const title = "Pub Sign Safari";

type Card = { signs: readonly SignTrail["stops"][number]["sign"][]; area: string };

function draw(canvas: HTMLCanvasElement, { signs, area }: Card) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const { display, body } = canvasFonts(canvas);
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
  print("P U B S   O F   T H E   U K", 114, `700 28px ${body}`, red);
  print(title, 236, `700 124px ${display}`, ink);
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
    } else if (word === "cat") {
      path(honey, "M-90 -105 L-35 -54 Q0 -63 35 -54 L90 -105 L86 16 Q84 86 0 94 Q-84 86 -86 16Z");
      for (const side of [-1, 1]) {
        ctx.save();
        ctx.scale(side, 1);
        path(red, "M75 -73 L71 -30 L48 -48Z");
        path(ink, "M17 12 Q25 -12 58 -9 Q48 20 17 12Z");
        dot(37, 1, 5, paper);
        path(paper, "M50 37 L129 22 L129 29 L50 42Z M50 48 L121 64 L120 71 L50 53Z");
        path(ink, "M0 45 Q10 62 26 48 Q20 72 0 56Z");
        ctx.restore();
      }
      path(ink, "M-14 32 H14 L0 47Z");
    } else if (word === "prince") {
      for (const angle of [-0.79, 0, 0.79]) {
        ctx.save();
        ctx.translate(0, 47);
        ctx.rotate(angle);
        path(paper, "M0 -165 Q-63 -121 -14 -52 L0 -21 L14 -52 Q63 -121 0 -165Z");
        path(honey, "M0 -146 L6 -30 L-6 -30Z");
        ctx.restore();
      }
      path(honey, "M-85 -1 L-35 32 L0 0 L35 32 L85 -1 L66 66 H-66Z M-66 76H66V92H-66Z");
      path(red, "M0 22 L15 40 L0 58 L-15 40Z");
    } else if (word === "cottage") {
      path(paper, "M-97 -5 H97 V85 H-97Z M49 -89 H79 V-30 H49Z");
      path(honey, "M-132 -4 L0 -107 L132 -4 V10 H-132Z");
      path(ink, "M-21 85V46 A21 21 0 0 1 21 46V85Z");
      dot(10, 62, 4, honey);
      for (const x of [-63, 63]) {
        ctx.fillStyle = ink;
        ctx.fillRect(x - 18, 28, 36, 34);
        ctx.fillStyle = honey;
        ctx.fillRect(x - 3, 28, 6, 34);
        ctx.fillRect(x - 18, 42, 36, 6);
      }
      dot(0, -36, 17, ink);
      dot(0, -36, 10, paper);
    } else {
      path(honey, "M-135 42 H135 L99 76 H-100Z M-4 -103 H4 V39 H-4Z");
      path(paper, "M-14 -88 Q-28 -28 -14 25 H-108Z M16 -69 Q88 -40 105 25 H16Z");
      path(index === 1 ? ink : red, "M2 -107 H88 L66 -90 L88 -76 H2Z");
      for (const x of [-60, 0, 60]) dot(x, 58, 7, ink);
      path(paper, "M-133 93 Q-100 76 -66 93 Q-33 109 0 93 Q33 76 66 93 Q100 109 133 93 Q100 126 66 107 Q33 91 0 107 Q-33 126 -66 107 Q-100 91 -133 107Z");
    }
    print(word.toUpperCase(), 153, `700 36px ${body}`, paper, 270);
    ctx.restore();
  }
  print(`${area} · Three signs spotted`, 826, `500 55px ${body}`, ink);
  print(BRAND_NAME, 888, `700 32px ${display}`, red);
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
    let current = true;
    void loadCanvasFonts(canvasFonts(node), title, area).then(() => {
      if (current) draw(node, { signs, area });
    });
    return () => { current = false; };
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
        if (outcome === "unavailable") setStatus("Couldn’t share. Take a screenshot instead.");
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
        setStatus(native ? "Couldn’t share. Take a screenshot instead." : "Couldn’t share. Save the postcard instead.");
      }
    } finally {
      setBusy(false);
    }
  }

  return <>
    <div className="signSafariActions">
      {!native && <Button type="button" onClick={save}>Save postcard</Button>}
      {(native || canShare) && <Button type="button" disabled={busy} variant={native ? "primary" : "secondary"} onClick={() => void share()}>
        Share postcard
      </Button>}
    </div>
    {status && <p role="status">{status}</p>}
    <canvas width={1440} height={960} ref={canvas} role="img" aria-label={`${area} postcard with three signs: ${signs.join(", ")}`} />
  </>;
}
