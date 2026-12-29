// JSX drops the white space of a line break. A tag or a value at a line end, with a word on the next
// line, prints the two as one word: "/api/saved-pubsroute". The space must be written as {" "}.

const PROSE_TAGS = new Set([
  "a", "abbr", "b", "cite", "code", "del", "dfn", "em", "i", "ins", "kbd", "mark", "q", "s", "samp",
  "small", "span", "strong", "sub", "sup", "time", "u", "var", "Link",
]);
// A conditional carries its own space (`{late ? " Closed." : ""}`), so only a plain value counts.
const VALUE_TYPES = new Set(["Identifier", "MemberExpression", "CallExpression"]);

const WORD_AFTER_BREAK = /^[ \t]*\r?\n[ \t\r\n]*[\p{L}\p{N}(“‘£]/u;
const WORD_BEFORE_BREAK = /[\p{L}\p{N}.,;:!?)’”%][ \t]*\r?\n[ \t\r\n]*$/u;

const isText = (node) => node?.type === "JSXText";
const literal = (node) =>
  node?.type === "JSXExpressionContainer" && typeof node.expression.value === "string" ? node.expression.value : null;

function hasContent(element) {
  return element.children.some((child) => !isText(child) || child.raw.trim() !== "");
}

/** The name to print for a child that joins the text beside it, or null. */
function joiner(node) {
  if (node?.type === "JSXExpressionContainer") return VALUE_TYPES.has(node.expression.type) ? "a value" : null;
  if (node?.type !== "JSXElement" || node.openingElement.name.type !== "JSXIdentifier") return null;
  const name = node.openingElement.name.name;
  return PROSE_TAGS.has(name) && hasContent(node) ? `<${name}>` : null;
}

function startsWithSpace(element) {
  const first = element.children?.[0];
  return isText(first) ? /^[ \t]+[^\s]/.test(first.raw) : /^\s/.test(literal(first) ?? "");
}

function endsWithSpace(element) {
  const last = element.children?.at(-1);
  return isText(last) ? /[^\s][ \t]+$/.test(last.raw) : /\s$/.test(literal(last) ?? "");
}

const lineBreak = {
  meta: {
    type: "problem",
    schema: [],
    messages: {
      dropped:
        'The line break beside {{name}} drops the space, so the words print as one. Write {" "} there, or keep the text on the same line if it must touch.',
    },
  },
  create(context) {
    function check(node) {
      node.children.forEach((child, index) => {
        if (!isText(child)) return;
        const previous = node.children[index - 1];
        const next = node.children[index + 1];
        const after = joiner(previous);
        if (after && WORD_AFTER_BREAK.test(child.raw) && !endsWithSpace(previous)) {
          context.report({ loc: previous.loc.end, messageId: "dropped", data: { name: after } });
        }
        const before = joiner(next);
        if (before && WORD_BEFORE_BREAK.test(child.raw) && !startsWithSpace(next)) {
          context.report({ loc: next.loc.start, messageId: "dropped", data: { name: before } });
        }
      });
    }
    return { JSXElement: check, JSXFragment: check };
  },
};

export const JSX_SPACING_FENCE_CONFIG = [
  {
    files: ["{app,components}/**/*.{jsx,tsx}"],
    plugins: { "jsx-spacing": { rules: { "line-break": lineBreak } } },
    rules: { "jsx-spacing/line-break": "error" },
  },
];
