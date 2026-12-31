import path from "node:path";

const banned = /\b(?:beli|house pint|unlock|your lot|usual lot|(?:your|the) crew|your mates|a mate|family table|chaos score|pint roulette|price pulse|zone tax|pubmaxxers|summon|vouch)\b/i;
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
    color: "Use CSS tokens from docs/DESIGN_SYSTEM.md instead of inline hex colors.",
  } },
  create(context) {
    const file = path.relative(process.cwd(), context.filename).split(path.sep).join("/");
    const remaining = { ...legacy[file] };
    function check(node, value) {
      if (typeof value !== "string") return;
      if (remaining[value] > 0) { remaining[value]--; return; }
      if (inStyle(node) && hex.test(value)) context.report({ node, messageId: "color" });
      if (isCopy(node) && banned.test(value)) context.report({ node, messageId: "copy" });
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
