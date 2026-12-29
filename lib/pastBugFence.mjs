// Each rule here refuses a construct that broke the product more than once.
// The sites that predate a rule are counted in eslint-suppressions.json, and
// ESLint fails when a count goes up or when a fixed site keeps its allowance.

const BROWSER_GLOBALS = new Set(["window", "document", "localStorage", "sessionStorage", "navigator", "matchMedia"]);
const FUNCTIONS = new Set(["FunctionDeclaration", "FunctionExpression", "ArrowFunctionExpression"]);

const isReference = (node, parent) =>
  !(parent.type === "MemberExpression" && parent.property === node && !parent.computed) &&
  !(parent.type === "Property" && parent.key === node && !parent.computed) &&
  !parent.type.startsWith("TS");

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
    const functionNamed = (identifier) => {
      let scope = sourceCode.getScope(identifier);
      while (scope) {
        const variable = scope.set.get(identifier.name);
        if (variable) {
          const definition = variable.defs[0]?.node;
          if (definition?.type === "FunctionDeclaration") return definition;
          if (definition?.type === "VariableDeclarator" && FUNCTIONS.has(definition.init?.type)) return definition.init;
          return null;
        }
        scope = scope.upper;
      }
      return null;
    };
    // The browser global an expression reads, through functions of this file.
    const browserRead = (root, seen = new Set()) => {
      if (seen.has(root)) return null;
      seen.add(root);
      const pending = [[root, root.parent]];
      while (pending.length > 0) {
        const [node, parent] = pending.pop();
        if (node.type === "Identifier" && isReference(node, parent)) {
          if (BROWSER_GLOBALS.has(node.name) && !functionNamed(node)) return node.name;
          const called = parent.type === "CallExpression" && parent.callee === node;
          const local = (called || node === root) && functionNamed(node);
          const found = local && browserRead(local.body, seen);
          if (found) return found;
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

const EMPTY_LIST = "ArrayExpression[elements.length=0]";
const failedReadAsEmpty = selectorRule(
  [
    `CallExpression[callee.property.name='catch'] > ArrowFunctionExpression.arguments:first-child > ${EMPTY_LIST}.body`,
    `CatchClause > BlockStatement > ReturnStatement:first-child:last-child > ${EMPTY_LIST}`,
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

const idAsLabel = selectorRule(
  [
    ":matches(JSXElement, JSXFragment) > JSXExpressionContainer > MemberExpression[property.name=/^(venue|pub|place)Id$/]",
    "JSXAttribute[name.name=/^(alt|aria-label|title)$/] > JSXExpressionContainer > MemberExpression[property.name=/^(venue|pub|place)Id$/]",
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
      "BinaryExpression[operator='+'] > Literal.left"(node) {
        if (typeof node.value === "string" && MONEY_SIGN.test(node.value)) report(node);
      },
    };
  },
};

// A server runs in UTC, so these read the wrong hour and day for half the year.
const localClock = selectorRule(
  "CallExpression[arguments.length=0][callee.property.name=/^get(Hours|Minutes|Day|Date|Month|FullYear)$/], CallExpression[callee.property.name=/^set(Hours|Minutes|Date|Month|FullYear)$/]",
  "This reads the clock of the machine, and a server runs in UTC. Read London time from lib/londonWallTime.ts.",
);

const nodeEnvProduction = selectorRule(
  "BinaryExpression:has(> MemberExpression[property.name='NODE_ENV']):has(> Literal[value='production'])",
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
    files: [`app/**/*.${SOURCE}`, `components/**/*.${SOURCE}`],
    plugins,
    rules: {
      "past-bug/hydration-state": "error",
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
    ignores: ["lib/deploymentEnv.ts"],
    plugins,
    rules: { "past-bug/local-clock": "error", "past-bug/node-env-production": "error" },
  },
];
