// JSX drops the white space of a line break. A tag or a value at a line end, with a word on the next
// line, prints the two as one word: "/api/saved-pubsroute". The space must be written as {" "}.
//
// The rule reads each side of a line break as a set of kinds: "space" (a written space), "text",
// "string" (a word from a string in braces), "tag" (an inline tag with content), "value" or "nothing"
// (a side that can print no text). It looks through conditionals, fragments and one tag for them. It
// reports a break with a word on one side and a word, a tag or a value on the other.
//
// It cannot see CSS, so it leaves these to the layout: two tags, a value beside a tag, and two values.
// It knows no component but Link and Button, and it reads one tag deep. Two sides that can each print
// nothing are read as the answers of one condition and left alone.
//
// It does not read every shape. These are examples of joins that pass, not a full list:
// - a form control (input, select, textarea) beside a word. Most labels stack on purpose.
// - a next word that starts with a sign such as "@", "$", "€", "#" or "/", or with a straight quote.
// - text that ends with a sign such as a hyphen, a dash, "&", "/" or a middle dot, or with a straight quote.
// - a value the rule cannot name: a string built with "+", arithmetic, `await`, a tagged template.
// - a child that prints nothing between two words.

const INLINE_TAGS = new Set([
  "a", "abbr", "b", "button", "cite", "code", "del", "dfn", "em", "i", "ins", "kbd", "mark", "q", "s",
  "samp", "small", "span", "strong", "sub", "sup", "time", "u", "var", "Button", "Link",
]);
const WORDS = new Set(["text", "string"]);
const JOINS = new Set(["text", "string", "tag", "value"]);
const WORD_START = /^[\p{L}\p{N}(“‘£]/u;
const WORD_END = /[\p{L}\p{N}.,;:!?)’”%…]$/u;

const isText = (node) => node?.type === "JSXText";
// The source text decides what JSX trims. A space written as an entity, such as `&#32;`, stays.
const isBlank = (node) => isText(node) && /^[ \t\r\n]*$/.test(node.raw);
const isComment = (node) => node.type === "JSXExpressionContainer" && node.expression.type === "JSXEmptyExpression";
const printed = (children) => children.filter((node) => !isComment(node));
const isFunction = (node) => node.type === "ArrowFunctionExpression" || node.type === "FunctionExpression";

/** The kind of the first or last character of a string. A decoded `&nbsp;` or `&#32;` is a space. */
function charKind(text, atStart, word) {
  if (text === "") return ["nothing"];
  if (atStart ? /^\s/u.test(text) : /\s$/u.test(text)) return ["space"];
  return (atStart ? WORD_START : WORD_END).test(text) ? [word] : [];
}

/** One end of a text child: its kinds, and whether JSX trims a line break there. */
function textEdge(node, atStart) {
  const gap = (atStart ? /^[ \t\r\n]*/ : /[ \t\r\n]*$/).exec(node.raw)[0];
  const text = atStart ? node.value.slice(gap.length) : node.value.slice(0, node.value.length - gap.length);
  if (gap !== "" && !gap.includes("\n")) return { kinds: ["space"], broke: false };
  return { kinds: charKind(text, atStart, "text"), broke: gap !== "" };
}

function expressionEdge(expression, atStart) {
  switch (expression.type) {
    case "Literal":
      if (typeof expression.value === "string") return charKind(expression.value, atStart, "string");
      return typeof expression.value === "number" ? ["string"] : ["nothing"];
    case "TemplateLiteral": {
      const text = (atStart ? expression.quasis[0] : expression.quasis.at(-1)).value.cooked ?? "";
      return text === "" ? ["value"] : charKind(text, atStart, "string");
    }
    case "Identifier":
      return expression.name === "undefined" ? ["nothing"] : ["value"];
    case "MemberExpression":
      return ["value"];
    case "CallExpression":
      // A call that takes a function draws a list, not a word.
      return expression.arguments.some(isFunction) ? [] : ["value"];
    case "ConditionalExpression":
      return [...expressionEdge(expression.consequent, atStart), ...expressionEdge(expression.alternate, atStart)];
    case "LogicalExpression":
      if (expression.operator === "&&") return ["nothing", ...expressionEdge(expression.right, atStart)];
      return [...expressionEdge(expression.left, atStart), ...expressionEdge(expression.right, atStart)];
    case "ChainExpression":
    case "TSAsExpression":
    case "TSNonNullExpression":
    case "TSSatisfiesExpression":
      return expressionEdge(expression.expression, atStart);
    case "JSXElement":
    case "JSXFragment":
      return edge(expression, atStart);
    default:
      return [];
  }
}

function childrenEdge(children, atStart) {
  const child = (atStart ? printed(children) : printed(children).toReversed()).find((node) => !isBlank(node) || !node.raw.includes("\n"));
  if (!child) return [];
  if (isBlank(child)) return ["space"];
  return isText(child) ? textEdge(child, atStart).kinds : edge(child, atStart);
}

/** The kinds that one end of a child that is not text can print. */
function edge(node, atStart) {
  if (node.type === "JSXExpressionContainer") return expressionEdge(node.expression, atStart);
  if (node.type === "JSXFragment") return childrenEdge(node.children, atStart);
  if (node.type !== "JSXElement" || node.openingElement.name.type !== "JSXIdentifier") return [];
  if (!INLINE_TAGS.has(node.openingElement.name.name) || node.children.every(isBlank)) return [];
  const inner = childrenEdge(node.children, atStart);
  return inner.length > 0 && inner.every((kind) => kind === "space") ? ["space"] : ["tag"];
}

function joins(before, after) {
  if (before.includes("nothing") && after.includes("nothing")) return false;
  return before.some((left) => after.some((right) => JOINS.has(left) && JOINS.has(right) && (WORDS.has(left) || WORDS.has(right))));
}

const lineBreak = {
  meta: {
    type: "problem",
    schema: [],
    messages: {
      dropped:
        'The line break here drops the space, so the two sides print as one word. Write {" "} between them, or keep them on one line if they must touch.',
    },
  },
  create(context) {
    function check(node) {
      // A comment in braces prints nothing, so the children on its two sides meet.
      const children = printed(node.children);
      children.forEach((left, index) => {
        if (isBlank(left)) return;
        let at = index + 1;
        let broke = false;
        while (isBlank(children[at])) {
          if (!children[at].raw.includes("\n")) return;
          broke = true;
          at += 1;
        }
        const right = children[at];
        if (!right) return;
        const before = isText(left) ? textEdge(left, false) : { kinds: edge(left, false), broke: false };
        const after = isText(right) ? textEdge(right, true) : { kinds: edge(right, true), broke: false };
        if (!broke && !before.broke && !after.broke) return;
        if (joins(before.kinds, after.kinds)) {
          context.report({ loc: isText(right) ? left.loc.end : right.loc.start, messageId: "dropped" });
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
