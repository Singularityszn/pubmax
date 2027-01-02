import path from "node:path";

const banned = /\b(?:beli|house pint|unlock|your lot|usual lot|(?:your|the) crew|a mate|family table|chaos score|pint roulette|price pulse|zone tax|pubmaxxers|summon|vouch)\b|\smates\b|\bmates\s/i;
const hex = /^#(?:[\da-f]{3}|[\da-f]{4}|[\da-f]{6}|[\da-f]{8})$/i;
const legacy = {
  "app/tonight/opengraph-image/route.tsx": { "#12100c": 1, "#ece3d2": 1, "#d3a44a": 1, "#a99f8b": 1 },
};
const uiAttributes = new Set(["title", "placeholder", "alt", "aria-label", "aria-description"]);

function isCopy(node) {
  if (node.type === "JSXText") return true;
  const parent = node.parent;
  if (parent?.type === "JSXAttribute") return uiAttributes.has(parent.name.name);
  for (let current = parent; current; current = current.parent) {
    if (current.type === "JSXExpressionContainer") return current.parent.type !== "JSXAttribute" || uiAttributes.has(current.parent.name.name);
    if (/^(?:Program|FunctionDeclaration|VariableDeclaration)$/.test(current.type)) return false;
  }
  return false;
}
// Check literal labels. Dynamic choices still need a rendered accessibility check.
function invalidEmoji(node, value) {
  const pictures = value.match(/\p{RGI_Emoji}/gv);
  if (!pictures) return false;
  const parent = (child) => {
    let p = child.parent;
    while (p && p.type !== "JSXElement" && p.type !== "JSXFragment") p = p.parent;
    return p;
  };
  const attr = (el, name) => el?.openingElement?.attributes.find((a) => a.name?.name === name)?.value?.value;
  const hidden = (element) => attr(element, "aria-hidden") === "true";
  const icon = parent(node);
  if (pictures.length > 1 || !hidden(icon) || node.parent.type === "JSXAttribute") return true;
  const item = parent(icon);
  if (!item) return false;
  if (item.children.some((child) => child !== icon && hidden(child) && child.children.some((part) =>
    part.type === "JSXText" && /\p{RGI_Emoji}/v.test(part.value)))) return true;
  if (attr(item, "role") === "alert" || /price|safety|privacy|legal|error/i.test(attr(item, "className"))) return true;
  const text = item.children.filter((child) => child.type === "JSXText").map((child) => child.value).join("");
  if (/[£€$]\s*\d/.test(text)) return true;
  return !text.trim() && !attr(item, "aria-label") && !item.children.some((child) =>
    child.type !== "JSXText" && child !== icon && !hidden(child));
}
function inStyle(node) {
  for (let current = node.parent; current; current = current.parent) {
    if (current.type === "JSXAttribute") return current.name.name === "style";
    if (current.type === "JSXElement" || current.type === "Program") return false;
  }
  return false;
}
const rule = {
  meta: { type: "problem", schema: [], messages: {
    copy: "Avoid banned UI copy. Follow docs/VOICE.md.",
    emoji: "Use one decorative emoji beside a label. Keep prices, safety, privacy, legal and error text clear.",
    color: "Use CSS tokens from docs/DESIGN_SYSTEM.md instead of inline hex colors.",
  } },
  create(context) {
    const file = path.relative(process.cwd(), context.filename).split(path.sep).join("/");
    const remaining = { ...legacy[file] };
    function check(node, value) {
      if (typeof value !== "string") return;
      if (remaining[value] > 0) { remaining[value]--; return; }
      if (inStyle(node) && hex.test(value)) context.report({ node, messageId: "color" });
      if (!isCopy(node)) return;
      if (banned.test(value)) context.report({ node, messageId: "copy" });
      if (invalidEmoji(node, value)) context.report({ node, messageId: "emoji" });
    }
    return {
      JSXText(node) { check(node, node.value); },
      Literal(node) { check(node, node.value); },
      TemplateElement(node) { check(node, node.value.cooked); },
    };
  },
};
const exceptions = {
  meta: { type: "problem", schema: [], messages: { waiver: "Use a line-level voice-honesty disable with -- and a reason." } },
  create(context) {
    return { Program() {
      for (const comment of context.sourceCode.getAllComments()) {
        const text = comment.value.trim();
        if (!/^eslint-disable(?:-next-line|-line)?\b/.test(text)) continue;
        const rules = text.split("--")[0].replace(/^eslint-disable(?:-next-line|-line)?/, "").trim();
        if (rules && !rules.split(/[,\s]+/).includes("voice-honesty/copy")) continue;
        if (!/^eslint-disable-(?:next-line|line)\b/.test(text) || !/--\s*\S/.test(text)) {
          context.report({ loc: comment.loc, messageId: "waiver" });
        }
      }
    } };
  },
};
export const VOICE_HONESTY_FENCE_CONFIG = [{
  files: ["{app,components}/**/*.{ts,tsx,jsx}"],
  plugins: { "voice-honesty": { rules: { copy: rule, exceptions } } },
  rules: { "voice-honesty/copy": "error", "voice-honesty/exceptions": "error" },
}];
