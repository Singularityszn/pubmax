import { canvasFonts, loadCanvasFonts } from "@/lib/canvasFonts";
import { signSeed } from "@/lib/wildPubSign";

const plate = `<defs>
 <path id="gleam" d="M0 -10 Q1 -1 8 0 Q1 1 0 10 Q-1 1 -8 0 Q-1 -1 0 -10Z"/>
 <clipPath id="disc"><circle cx="160" cy="160" r="106"/></clipPath>
 <pattern id="lines" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(32)"><path d="M0 0v5" stroke="#8a4a15" stroke-width=".8" opacity=".36"/></pattern>
 <pattern id="sea" width="34" height="11" patternUnits="userSpaceOnUse"><path d="M-8 3q8 -5 17 0t17 0t17 0" fill="none" stroke="#f9e7b5" stroke-width="1.7"/></pattern>
 <g id="volute" stroke="#ffda81" stroke-width="1.7" fill="none" stroke-linecap="round">
 <path d="M0 0q-12 15-3 42M-3 38q-9-6-9-14q8 4 9 14M-5 25q-7-8-5-14q6 6 5 14M-4 15q0-9 4-12M-5 28q7-3 9-12q-7 3-9 12M-3 39q7-5 8-12q-7 4-8 12"/>
 </g>
</defs>`;

const ship = `<g id="shipPic" clip-path="url(#disc)">
 <rect width="320" height="320" fill="#feefc6"/>
 <circle cx="160" cy="150" r="77" fill="#ffc04e"/>
 <circle cx="160" cy="150" r="77" fill="url(#lines)"/>
 <g fill="none" stroke="#155747" stroke-linecap="round" stroke-width="1.5">
 <path d="M46 143h46m-42 -6h27q2-11 13-6m139 10h55m-75-6h12q10-14 18-5h12m-166 23H37m184-2h55M65 161h26m121 5h53m-207 6h46" opacity=".65"/>
 <path stroke-width="2.4" d="M85 116q8-2 11 5q1-7 10-10m104-7q7-2 11 4q2-7 10-7m-41-13q7-1 9 4q3-6 9-6"/>
 </g>
 <path d="M42 205Q66 191 92 201T133 202T179 200T224 199T284 200V290H42Z" fill="#0a574b"/>
 <path d="M39 202q21-9 51-1t45 1t41 1t43-1t63 0V290H39Z" fill="url(#sea)"/>
 <g stroke="#083b36" stroke-width="3.3" stroke-linejoin="round" stroke-linecap="round">
  <path d="M144 192V75M187 188v-80M112 196l-2-75M161 196L138 92M145 97L78 186M147 95L201 188m-14-67l49 53M82 191l-18-16m139 8 37-13" fill="none"/>
  <path d="M145 77q9 -8 21-2t17 0l-7 8 7 6q-13 2-20-1t-18 1z" fill="#f37069" stroke-width="2.3"/>
  <path d="M140 99q-9 24-26 44q18-6 42-2q-5-16-4-42q-6-2-12 0ZM111 148q-5 16-20 31q26-6 67-1q-5-13-3-32q-26-4-44 2ZM162 113q11 16 23 28l-24-2q2-7 1-26ZM161 145q15 0 27 3l12 25-40 4q6-10 1-32ZM193 125q5 22 36 45l-24 2q-7-21-12-47ZM105 138q-10 24-32 39l13 2q17-21 19-41Z" fill="#fff2cf" stroke-width="2.9"/>
  <g stroke-width="1.4" stroke="#508374" fill="none"><path d="M143 106q-5 17-17 29l21-1M117 154q-4 9-13 17q23-4 46 0M168 152q4 10 1 18l18-2"/></g>
  <path d="M77 182q51 16 153-6l-24 31q-55 10-112 2Z" fill="#bb4933"/>
  <path d="M84 191q51 16 135-4l-8 10q-65 16-121 3Z" fill="#f4c258" stroke-width="2.2"/>
 </g>
 <g fill="#fff2ca"><path d="M49 217q14-16 40-9t41 0q-15 12-37 6t-44 3m90 0q26-9 47-6t36-4t41-1q-12-1-29 7t-30 5t-32-2t-33 1"/><use href="#gleam" x="159" y="243"/></g>
</g>`;

const bell = `<g id="bellPic" clip-path="url(#disc)">
<rect width="320" height="320" fill="#20255a"/>
<circle cx="160" cy="160" r="73" fill="#313179"/>
<circle cx="160" cy="160" r="85" stroke="#e1a0c4" opacity=".4" stroke-width="1.5" fill="none" stroke-dasharray="1.5 4"/>
<g fill="none" stroke="#ffcd88" stroke-width="2.6" stroke-linecap="round">
  ${repeat(12, '<path d="M160 64v10"/><path transform="rotate(10 160 160)" d="M160 64v4"/><path transform="rotate(20 160 160)" d="M160 64v4"/>')}
</g>
<g fill="#fff5cf">${[
  [92, 120, 0.9], [112, 103, 0.4], [212, 102, 0.84], [232, 139, 0.5], [89, 180, 0.65], [230, 194, 0.6], [197, 224, 0.4],
  [105, 207, 0.4], [155, 232, 0.84], [132, 216, 0.4], [199, 136, 0.5], [128, 81, 0.4], [206, 183, 0.5], [111, 151, 0.4],
].map(([x, y, size]) => `<use href="#gleam" transform="translate(${x} ${y}) scale(${size})"/>`).join("")}</g>
<path d="M196 87a28 28 0 1 0 23 39q-38 3-23-39Z" fill="#ffdfaa"/>
<g stroke="#251936" stroke-linejoin="round" stroke-linecap="round" stroke-width="3.1" transform="rotate(-16 160 160)">
<circle cx="160" cy="106" r="11" fill="none" stroke="#ffbd6e" stroke-width="6.6"/>
<path d="M122 180c9-23-3-58 33-68h10c35 8 24 43 34 68l13 14q-49 28-104 0Z" fill="#ec7940"/>
<path d="M125 180q10-19 7-32q3-26 24-33q-13 33-6 70z" fill="#ffc86c" stroke="none"/>
<path d="M148 126q-13 15-11 34m-1 6-2 10" stroke="#fff3c4" fill="none" stroke-width="5"/>
<path d="M111 188q49-13 97 0l7 8q-53 26-110 0Z" fill="#ffc76a"/>
<ellipse cx="160" cy="197" rx="55" ry="12" fill="#fff2b4"/>
<ellipse cx="160" cy="198" rx="47" ry="8.5" fill="#7b2843" stroke-width="1.7"/>
<path d="M148 196q13-4 25 0q-2 25-17 22q-12-3-8-22Z" fill="#f59b43"/>
<path d="M152 200q-1 9 5 10" stroke="#fff1bb" fill="none"/>
<path d="M124 174q31-10 73 0m-66-36q20-13 57-3" fill="none" stroke="#562643" stroke-width="2"/>
<path d="M146 110q13-5 27 0v7q-15-4-27 0Z" fill="#ffbd56"/>
</g>
<g fill="none" stroke-linecap="round" stroke-width="2.75" stroke="#fda594"><path d="M89 145q-4 12 1 25m6-22q-2 12 2 18m111-15q9 8 12 17m-6-21q11 9 13 19"/></g>
</g>`;

const gilt = `<g fill="#ffd381">
 <use href="#gleam" x="34" y="157"/><use href="#gleam" x="286" y="157"/>
 <circle cx="45" cy="106" r="3"/><circle cx="275" cy="106" r="3"/>
 <circle cx="44" cy="207" r="3"/><circle cx="276" cy="207" r="3"/>
 <path d="M42 118l-6 20M278 118l6 20M38 178l4 15M282 178l-4 15" stroke="#ffd381" stroke-width="2" fill="none" stroke-linecap="round"/>
 <use href="#volute" transform="translate(56 226) rotate(-50)"/><use href="#volute" transform="translate(264 226) scale(-1 1) rotate(-50)"/>
</g>`;

function repeat(count: number, path: string) {
  return Array.from({ length: count }, (_, i) =>
    `<g transform="rotate(${360 * i / count} 160 160)">${path}</g>`).join("");
}

const rose = `<g stroke="#4a202e" stroke-linejoin="round" stroke-width="3">
  <circle cx="160" cy="160" r="106" fill="#fff0bc"/>
  <circle cx="160" cy="160" r="95" fill="url(#lines)" stroke-dasharray="2 5"/>
  ${repeat(5, `<path fill="#196351" d="M160 160Q126 120 160 67Q194 120 160 160Z"/>
    <path fill="none" stroke="#d2b664" d="M160 122V79m0 30-10-12m10 12 10-12"/>`)}
  ${repeat(5, `<g transform="rotate(36 160 160)">
    <path fill="#b62940" d="M160 162C112 132 95 67 160 85C225 67 208 132 160 162Z"/>
    <path fill="#f66c55" d="M160 145Q94 82 160 93Q226 82 160 145Z"/>
    <path fill="#fff0bc" d="M160 160Q103 100 160 113Q217 100 160 160Z"/>
    <path fill="none" stroke="#cb7d35" d="M160 130v-10m-7 11-6-9m20 9 6-9"/>
  </g>`)}
  <circle cx="160" cy="160" r="29" fill="#ec9834"/>
  <circle cx="160" cy="160" r="22" fill="#ffcf64" stroke-dasharray="2 4"/>
  ${repeat(8, '<circle cx="160" cy="147" r="2" fill="#9e3725"/>')}
  <circle cx="160" cy="160" r="6" fill="#fff1bc"/>
</g>`;

const crown = `<g clip-path="url(#disc)" stroke="#311c32" stroke-width="3" stroke-linejoin="round">
  <rect width="320" height="320" fill="#772d44"/>
  ${repeat(24, '<path d="M160 160L153 51h14Z" fill="#a2404b" stroke="none"/>')}
  ${repeat(12, '<use href="#gleam" x="160" y="70" fill="#ffe2a9" stroke="none"/>')}
  <path fill="#b82645" d="M99 192Q49 100 130 114Q160 84 190 114Q271 100 221 192Z"/>
  <path fill="#e96e51" d="M101 142Q99 110 132 126Q160 100 188 126Q221 110 219 142L160 176Z"/>
  <path fill="#ffcf63" d="M151 170L155 102H142V91H155V81H165V91H178V102H165L169 170Z"/>
  <path fill="#ffcf63" d="M100 195L81 129Q129 183 121 143Q154 185 160 121Q166 185 199 143Q191 183 239 129L220 195Z"/>
  <path fill="#e28935" d="M99 181Q160 162 221 181L218 209Q160 195 102 209Z"/>
  <path fill="#ffdb88" d="M96 185Q160 166 224 185V178Q160 159 96 178ZM99 213Q160 198 221 213V205Q160 190 99 205Z"/>
  <path fill="#1d7267" d="M143 185L160 173L177 185L160 197Z"/>
  <path fill="none" stroke="#fff2bb" d="M150 185L160 178L166 182"/>
  <circle cx="120" cy="190" r="7" fill="#aa1e44"/><circle cx="200" cy="190" r="7" fill="#aa1e44"/>
</g>`;

function motif(name: string, seed: number) {
  if (/\b(ship|sailors?|anchor|admiral|harbour|dock|water|navy|wharf)\b/i.test(name)) return ship;
  if (/\b(bells?|moon|stars?|night|midnight)\b/i.test(name)) return bell;
  if (/\b(king|queen|royal|prince|duke|crown|arms|castle)\b/i.test(name)) return crown;
  if (/\b(rose|flower|garden|oak|tree|bush)\b/i.test(name)) return rose;
  return [ship, bell, crown, rose][seed % 4];
}

// An SVG image cannot see the page's font faces. Paint the two arcs on the canvas.
function lettering(ctx: CanvasRenderingContext2D, label: string, family: string, top: boolean) {
  const letters = [...label.trim().normalize("NFC").toUpperCase()];
  const radius = top ? 121 : 136;
  const spacing = top ? 2 : 3;
  ctx.font = `700 24px ${family}`;
  const advances = letters.map((letter) => ctx.measureText(letter).width + spacing);
  const width = advances.reduce((sum, value) => sum + value, 0);
  const scale = Math.min((top ? 22 : 19) / 24, (top ? 251 : 226) / width);
  let start = -width / 2;
  for (const [i, advance] of advances.entries()) {
    ctx.save();
    ctx.translate(160, 160);
    ctx.rotate((top ? 1 : -1) * (start + advance / 2) * scale / radius);
    ctx.translate(0, top ? -radius : radius);
    ctx.scale(scale, scale);
    ctx.fillText(letters[i]!, 0, 0);
    ctx.restore();
    start += advance;
  }
}

function artwork(name: string, area: string) {
  const seed = signSeed(name + " " + area);
  const scene = motif(name, seed);
  const ink = scene === ship ? "#073f37" : scene === bell ? "#45224b" :
    ["#712032", "#133847", "#24443b", "#4f2442"][(seed >>> 4) % 4];
  const edge = Array.from({ length: 136 }, (_, i) => {
    const a = Math.PI * i / 68;
    const r = i % 2 ? 151.6 : 154;
    return `${160 + r * Math.cos(a)},${160 + r * Math.sin(a)}`;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="1280" viewBox="0 0 320 320">
    ${plate}
    <polygon points="${edge.join(" ")}" fill="#ebddba" stroke="#ede0be" stroke-width="3" stroke-linejoin="round"/>
    <circle cx="160" cy="160" r="149" fill="${ink}" stroke="#221b38" stroke-width="2"/>
    <circle cx="160" cy="160" r="144.5" fill="none" stroke="#ffd68a" stroke-width="1.5"/>
    <circle cx="160" cy="160" r="112" fill="#ffe3a3"/>
    <circle cx="160" cy="160" r="109" fill="${ink}"/>
    ${scene}${gilt}
    ${area ? `<rect x="127" y="229" width="66" height="19" rx="9" fill="${ink}" stroke="#ffda81"/>` : ""}
  </svg>`;
}

function archivePostcard(mat: HTMLCanvasElement): string {
  const card = document.createElement("canvas");
  card.width = 1440;
  card.height = 960;
  const ctx = card.getContext("2d");
  if (!ctx) throw new Error("Canvas unavailable");
  ctx.fillStyle = "#efe3c4";
  ctx.fillRect(0, 0, card.width, card.height);
  ctx.strokeStyle = "#28483e";
  ctx.lineWidth = 4;
  ctx.strokeRect(24, 24, 1392, 912);
  ctx.lineWidth = 2;
  ctx.strokeRect(34, 34, 1372, 892);
  for (const x of [156, 1284]) {
    ctx.fillStyle = "#28483e";
    ctx.fillRect(x - 1, 128, 2, 308);
    ctx.fillRect(x - 1, 524, 2, 308);
    ctx.save();
    ctx.translate(x, 480);
    ctx.rotate(Math.PI / 4);
    ctx.fillRect(-16, -16, 32, 32);
    ctx.strokeRect(-21, -21, 42, 42);
    ctx.restore();
  }
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(mat, 280, 40, 880, 880);
  const encoded = card.toDataURL("image/png").split(",")[1];
  if (!encoded) throw new Error("Postcard unavailable");
  return encoded;
}

export async function drawBeermat(canvas: HTMLCanvasElement, name: string, area: string) {
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas unavailable");
  const fonts = canvasFonts();
  const image = new Image();
  image.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(artwork(name, area));
  await Promise.all([image.decode(), loadCanvasFonts(fonts, name, area)]);
  ctx.setTransform(canvas.width / 320, 0, 0, canvas.height / 320, 0, 0);
  ctx.clearRect(0, 0, 320, 320);
  ctx.drawImage(image, 0, 0, 320, 320);
  ctx.textAlign = "center";
  ctx.fillStyle = "#fff0c5";
  lettering(ctx, name, fonts.display, true);
  lettering(ctx, area || "PubMaxx", area ? fonts.body : fonts.display, false);
  if (area) {
    ctx.font = `700 10px ${fonts.display}`;
    ctx.fillText("PUBMAXX", 160, 242, 58);
  }
}

export async function printBeermat(name: string, area: string, native: boolean) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1280;
  await drawBeermat(canvas, name, area);
  const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!png) throw new Error("Image unavailable");
  const file = new File([png], "pubmaxx-beermat.png", { type: "image/png" });
  return { file, postcard: native ? archivePostcard(canvas) : undefined };
}
