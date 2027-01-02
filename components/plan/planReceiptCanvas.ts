import type { canvasFonts } from "@/lib/canvasFonts";
import { RECEIPT_HEADER, type PlanReceipt } from "@/lib/planReceipt";

const WIDTH = 600;
const LINE = 34;
const SIDE = 36;
const SCALE = 2;
// A paper receipt reads the same in light and night theme, so the image keeps its own ink.
const PAPER = "#fbf7ef";
const INK = "#17171a";

function fit(context: CanvasRenderingContext2D, text: string, width: number): string {
  if (context.measureText(text).width <= width) return text;
  let cut = text;
  while (cut.length > 1 && context.measureText(`${cut}…`).width > width) cut = cut.slice(0, -1);
  return `${cut.trimEnd()}…`;
}

function dash(context: CanvasRenderingContext2D, y: number): void {
  context.save();
  context.setLineDash([6, 6]);
  context.strokeStyle = INK;
  context.beginPath();
  context.moveTo(SIDE, y);
  context.lineTo(WIDTH - SIDE, y);
  context.stroke();
  context.restore();
}

function row(context: CanvasRenderingContext2D, left: string, right: string | null, y: number): void {
  const rightWidth = right ? context.measureText(right).width + 24 : 0;
  context.textAlign = "left";
  context.fillText(fit(context, left, WIDTH - SIDE * 2 - rightWidth), SIDE, y);
  if (!right) return;
  context.textAlign = "right";
  context.fillText(right, WIDTH - SIDE, y);
}

/** Draws the receipt on a canvas, with a torn bottom edge. Null when the browser has no 2-D canvas. */
export function drawPlanReceipt(receipt: PlanReceipt, fonts: ReturnType<typeof canvasFonts>): HTMLCanvasElement | null {
  const height = 400 + receipt.rows.length * LINE + (receipt.cheapest ? 36 : 0);
  const canvas = document.createElement("canvas");
  canvas.width = WIDTH * SCALE;
  canvas.height = height * SCALE;
  const context = canvas.getContext("2d");
  if (!context) return null;
  context.scale(SCALE, SCALE);
  context.fontKerning = "none";
  context.fillStyle = PAPER;
  context.beginPath();
  context.moveTo(0, 0);
  context.lineTo(WIDTH, 0);
  for (let tooth = 0; tooth <= 30; tooth += 1) context.lineTo(WIDTH - (tooth * WIDTH) / 30, height - (tooth % 2 ? 0 : 10));
  context.closePath();
  context.fill();

  context.fillStyle = INK;
  context.textAlign = "center";
  context.font = `800 40px ${fonts.display}`;
  context.fillText("PUBMAXX", WIDTH / 2, 64);
  context.font = `700 16px ${fonts.body}`;
  context.fillText(RECEIPT_HEADER, WIDTH / 2, 92);
  context.font = `700 20px ${fonts.display}`;
  context.fillText(fit(context, receipt.title.toUpperCase(), WIDTH - SIDE * 2), WIDTH / 2, 126);
  context.font = `500 16px ${fonts.body}`;
  context.fillText(receipt.drinkLine.toUpperCase(), WIDTH / 2, 152);
  dash(context, 172);

  let y = 210;
  context.font = `600 20px ${fonts.body}`;
  for (const line of receipt.rows) {
    row(context, line.label.toUpperCase(), line.price.toUpperCase(), y);
    y += LINE;
  }
  dash(context, y - 10);
  y += 26;
  context.font = `700 24px ${fonts.body}`;
  row(context, receipt.total.label.toUpperCase(), receipt.total.price, y);
  context.font = `500 18px ${fonts.body}`;
  if (receipt.cheapest) {
    y += 36;
    row(context, `CHEAPEST: ${receipt.cheapest.toUpperCase()}`, null, y);
  }
  y += 34;
  for (let bar = 0; bar < 46; bar += 1) context.fillRect(120 + bar * 8, y, ((bar * 7) % 3) + 1, 46);
  y += 76;
  context.textAlign = "center";
  context.font = `500 16px ${fonts.body}`;
  context.fillText(new URL(receipt.site).host.toUpperCase(), WIDTH / 2, y);
  return canvas;
}
