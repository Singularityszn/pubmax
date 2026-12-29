// Each rule here refuses a construct that broke the product more than once.
// The sites that predate a rule are counted in eslint-suppressions.json, and
// ESLint fails when a count goes up or when a fixed site keeps its allowance.

const BROWSER_GLOBALS = new Set(["window", "document", "localStorage", "sessionStorage", "navigator", "matchMedia"]);
const FUNCTIONS = new Set(["FunctionDeclaration", "FunctionExpression", "ArrowFunctionExpression"]);

const VALUE_WRAPPERS = new Set(["TSAsExpression", "TSNonNullExpression", "TSSatisfiesExpression", "TSTypeAssertion"]);

const isReference = (node, parent) =>
  !(parent.type === "MemberExpression" && parent.property === node && !parent.computed) &&
  !(parent.type === "Property" && parent.key === node && !parent.computed);

// The server renders a state initialiser too, and has no browser to read. The
// first client render then disagrees with the server HTML and React drops it.
const hydrationState = {
  meta: {
    type: "problem",
    schema: [],
    messages: {
      browser:
        "This state initialiser reads {{name}}, so the first client render differs from the server HTML. Read it with useSyncExternalStore or in an effect.",
    },
  },
  create(context) {
    const { sourceCode } = context;
    // How this file declares a name, or null for a global.
    const definitionOf = (identifier) => {
      for (let scope = sourceCode.getScope(identifier); scope; scope = scope.upper) {
        const definition = scope.set.get(identifier.name)?.defs[0];
        if (definition) return definition;
      }
      return null;
    };
    const functionOf = (definition) => {
      if (definition.type === "FunctionName") return definition.node;
      return definition.type === "Variable" && FUNCTIONS.has(definition.node.init?.type) ? definition.node.init : null;
    };
    // The browser global an expression reads, through the functions of this file that it calls.
    const browserRead = (root, seen = new Set()) => {
      if (seen.has(root)) return null;
      seen.add(root);
      const pending = [[root, root.parent]];
      while (pending.length > 0) {
        const [node, parent] = pending.pop();
        if (node.type === "Identifier") {
          if (!isReference(node, parent)) continue;
          const definition = definitionOf(node);
          if (!definition) {
            if (BROWSER_GLOBALS.has(node.name)) return node.name;
            continue;
          }
          // Called here, handed to a call such as map, or the initialiser itself.
          const runs = parent.type === "CallExpression" || parent.type === "NewExpression" || node === root;
          const local = runs && functionOf(definition);
          const found = local?.body && browserRead(local, seen);
          if (found) return found;
          continue;
        }
        // A function that the initialiser only makes runs later, after hydration. One that is
        // called, or handed to a call such as map, runs now.
        const runsNow = node === root || parent.type === "CallExpression" || parent.type === "NewExpression";
        if (FUNCTIONS.has(node.type) && !runsNow) continue;
        if (node.type.startsWith("TS")) {
          if (VALUE_WRAPPERS.has(node.type)) pending.push([node.expression, node]);
          continue;
        }
        for (const key of sourceCode.visitorKeys[node.type] ?? []) {
          const child = node[key];
          for (const next of Array.isArray(child) ? child : [child]) {
            if (next && typeof next.type === "string") pending.push([next, node]);
          }
        }
      }
      return null;
    };
    return {
      "CallExpression[callee.name='useState'], CallExpression[callee.property.name='useState']"(node) {
        const initialiser = node.arguments[0];
        if (!initialiser) return;
        const name = browserRead(initialiser);
        if (name) context.report({ node: initialiser, messageId: "browser", data: { name } });
      },
    };
  },
};

const selectorRule = (selector, message) => ({
  meta: { type: "problem", schema: [], messages: { refused: message } },
  create: (context) => ({ [selector]: (node) => context.report({ node, messageId: "refused" }) }),
});

const EMPTY_LIST =
  ":matches(ArrayExpression[elements.length=0], TSAsExpression[expression.type='ArrayExpression'][expression.elements.length=0])";
const failedReadAsEmpty = selectorRule(
  [
    `CallExpression[callee.property.name='catch'] > ArrowFunctionExpression.arguments:first-child > ${EMPTY_LIST}.body`,
    `CallExpression[callee.property.name='catch'] > :function.arguments:first-child > BlockStatement > ReturnStatement > ${EMPTY_LIST}`,
    `TryStatement:has(.block AwaitExpression) > CatchClause > BlockStatement > ReturnStatement > ${EMPTY_LIST}`,
  ].join(", "),
  "A failed read must not look like an empty list. Keep the failure, and show that the read failed.",
);

// A fixed small image has one file per pixel density. A filling or wide one has many.
const IMAGE = "JSXOpeningElement[name.name=/Image$/]:not(:has(> JSXAttribute[name.name='sizes'])):not(:has(> JSXSpreadAttribute))";
const imageSizes = selectorRule(
  [
    `${IMAGE}:has(> JSXAttribute[name.name='fill'])`,
    `${IMAGE}:has(> JSXAttribute[name.name='priority']):has(JSXAttribute[name.name='width'] Literal[value>=400])`,
  ].join(", "),
  "Give this image a sizes value. Without one a phone downloads the desktop file.",
);

const scriptSource = selectorRule(
  "JSXOpeningElement[name.name='script']:has(> JSXAttribute[name.name='src']):not(:has(> JSXAttribute[name.name='async']))",
  "React runs a script tag after a client navigation only when it is async. Give it async, or load it with next/script.",
);

const PLACE_ID = "/^(venue|pub|place)Id$/";
const ID_VALUE = `:matches(MemberExpression[computed=false][property.name=${PLACE_ID}], ChainExpression[expression.computed=false][expression.property.name=${PLACE_ID}], Identifier[name=${PLACE_ID}])`;
const idAsLabel = selectorRule(
  [
    `:matches(JSXElement, JSXFragment) > JSXExpressionContainer > ${ID_VALUE}`,
    `JSXAttribute[name.name=/^(alt|aria-label|title)$/] > JSXExpressionContainer > ${ID_VALUE}`,
  ].join(", "),
  "This shows an internal id to a person. Show the name of the place.",
);

// Prices are in pounds or euros. lib/formatGbp.ts takes the currency.
const MONEY_SIGN = /[£€]\s*$/;
const moneyLiteral = {
  meta: {
    type: "problem",
    schema: [],
    messages: { sign: "Format money with formatMoney from lib/formatGbp.ts. It takes the currency of the venue." },
  },
  create(context) {
    const report = (node) => context.report({ node, messageId: "sign" });
    return {
      TemplateLiteral(node) {
        for (const quasi of node.quasis) if (!quasi.tail && MONEY_SIGN.test(quasi.value.raw)) report(quasi);
      },
      JSXText(node) {
        const siblings = node.parent.children;
        const next = siblings[siblings.indexOf(node) + 1];
        if (next?.type === "JSXExpressionContainer" && MONEY_SIGN.test(node.value)) report(node);
      },
      "BinaryExpression[operator='+'] > Literal.left, BinaryExpression[operator='+'] > BinaryExpression[operator='+'].left > Literal.right"(node) {
        if (typeof node.value === "string" && MONEY_SIGN.test(node.value)) report(node);
      },
    };
  },
};

// A server runs in UTC, so these read the wrong hour and day for half the year.
// A client component runs on the phone, which has the clock of the person.
const localClock = {
  meta: {
    type: "problem",
    schema: [],
    messages: {
      machine: "This reads the clock of the machine, and a server runs in UTC. Read London time from lib/londonWallTime.ts.",
      zone: 'Name the time zone: { timeZone: "Europe/London" }. A server formats in UTC.',
    },
  },
  create(context) {
    const first = context.sourceCode.ast.body[0];
    if (first?.type === "ExpressionStatement" && first.directive === "use client") return {};
    return {
      "CallExpression[arguments.length=0][callee.property.name=/^get(Hours|Minutes|Day|Date|Month|FullYear)$/], CallExpression[callee.property.name=/^set(Hours|Minutes|Date|Month|FullYear)$/]"(
        node,
      ) {
        context.report({ node, messageId: "machine" });
      },
      "CallExpression[callee.property.name=/^toLocale(Date|Time)String$/]"(node) {
        const options = node.arguments[1];
        if (options && options.type !== "ObjectExpression") return;
        const named = options?.properties.some((property) => property.type !== "Property" || (property.key.name ?? property.key.value) === "timeZone");
        if (!named) context.report({ node, messageId: "zone" });
      },
    };
  },
};

const nodeEnvProduction = selectorRule(
  "BinaryExpression:has(> MemberExpression:matches([property.name='NODE_ENV'], [property.value='NODE_ENV'])):has(> Literal[value='production'])",
  "NODE_ENV is also production on a Vercel preview. Ask isDeployedProduction() in lib/deploymentEnv.ts.",
);

const PAST_BUG_RULES = {
  "hydration-state": hydrationState,
  "failed-read-as-empty": failedReadAsEmpty,
  "image-sizes": imageSizes,
  "script-source": scriptSource,
  "id-as-label": idAsLabel,
  "money-literal": moneyLiteral,
  "local-clock": localClock,
  "node-env-production": nodeEnvProduction,
};

const SOURCE = "{js,jsx,mjs,cjs,ts,tsx}";
const plugins = { "past-bug": { rules: PAST_BUG_RULES } };

export const PAST_BUG_FENCE_CONFIG = [
  {
    files: [`app/**/*.${SOURCE}`, `components/**/*.${SOURCE}`, `lib/**/*.${SOURCE}`],
    plugins,
    rules: { "past-bug/hydration-state": "error" },
  },
  {
    files: [`app/**/*.${SOURCE}`, `components/**/*.${SOURCE}`],
    plugins,
    rules: {
      "past-bug/failed-read-as-empty": "error",
      "past-bug/image-sizes": "error",
      "past-bug/script-source": "error",
      "past-bug/id-as-label": "error",
    },
  },
  {
    // A moderator works with ids.
    files: [`app/admin/**/*.${SOURCE}`],
    rules: { "past-bug/id-as-label": "off" },
  },
  {
    // A route answers a caller, which has its own failure envelope.
    files: [`app/api/**/*.${SOURCE}`],
    rules: { "past-bug/failed-read-as-empty": "off" },
  },
  {
    files: [`app/**/*.${SOURCE}`, `components/**/*.${SOURCE}`, `lib/**/*.${SOURCE}`],
    ignores: ["lib/formatGbp.ts"],
    plugins,
    rules: { "past-bug/money-literal": "error" },
  },
  {
    files: [`app/**/*.${SOURCE}`, `lib/**/*.${SOURCE}`],
    plugins,
    rules: { "past-bug/local-clock": "error", "past-bug/node-env-production": "error" },
  },
  {
    files: ["lib/deploymentEnv.ts"],
    rules: { "past-bug/node-env-production": "off" },
  },
];

// The sites that predate each rule. Lower a number when a site is fixed. Never raise one:
// a new site is a new bug of a kind that already cost a fix.
const SUPPRESSION_CEILING = {
  "past-bug/failed-read-as-empty": 9,
  "past-bug/hydration-state": 27,
  "past-bug/local-clock": 21,
  "past-bug/money-literal": 36,
  "past-bug/node-env-production": 39,
};

/** @param {Record<string, Record<string, { count: number }>>} suppressions eslint-suppressions.json */
export function suppressionCeilingErrors(suppressions) {
  const totals = {};
  for (const rules of Object.values(suppressions)) {
    for (const [rule, { count }] of Object.entries(rules)) totals[rule] = (totals[rule] ?? 0) + count;
  }
  const errors = [];
  if (!Object.values(totals).every((total) => Number.isInteger(total))) return ["eslint-suppressions.json holds a count that is not a whole number."];
  for (const rule of new Set([...Object.keys(totals), ...Object.keys(SUPPRESSION_CEILING)])) {
    const total = totals[rule] ?? 0;
    const ceiling = SUPPRESSION_CEILING[rule];
    if (ceiling === undefined) errors.push(`eslint-suppressions.json may not suppress ${rule}. Fix the code.`);
    else if (total > ceiling) errors.push(`${rule} is suppressed at ${total} sites and the ceiling is ${ceiling}. Fix the new site.`);
    else if (total < ceiling) errors.push(`${rule} is down to ${total} sites. Lower its ceiling in lib/pastBugFence.mjs from ${ceiling}.`);
  }
  return errors;
}
