// Each rule here refuses a construct that broke the product more than once.
// The sites that predate a rule are counted in eslint-suppressions.json. ESLint fails when a
// file gains a site or a fixed site keeps its allowance, and scripts/assert-lint-ratchet.mjs
// fails when a count is higher than on the base revision.

const BROWSER_GLOBALS = new Set([
  "window",
  "document",
  "localStorage",
  "sessionStorage",
  "navigator",
  "matchMedia",
  "location",
  "history",
  "screen",
]);
const FUNCTIONS = new Set(["FunctionDeclaration", "FunctionExpression", "ArrowFunctionExpression"]);
// These call their callback before they return.
const CALLS_BACK_NOW = new Set(["map", "flatMap", "filter", "find", "findIndex", "some", "every", "reduce", "forEach", "sort", "from"]);
const VALUE_WRAPPERS = new Set(["TSAsExpression", "TSNonNullExpression", "TSSatisfiesExpression", "TSTypeAssertion"]);
const MOST_HELPERS = 50;

const isReference = (node, parent) =>
  !(parent.type === "MemberExpression" && parent.property === node && !parent.computed) &&
  !(parent.type === "Property" && parent.key === node && !parent.computed);

const runsNow = (node, parent) => {
  if (parent.type !== "CallExpression" && parent.type !== "NewExpression") return false;
  if (parent.callee === node) return true;
  return parent.callee.type === "MemberExpression" && CALLS_BACK_NOW.has(parent.callee.property.name);
};

/** Each node under `root` with its parent. `enter` says whether to go into a node. */
function* under(sourceCode, root, enter = () => true) {
  const pending = [[root, root.parent]];
  while (pending.length > 0) {
    const [node, parent] = pending.pop();
    yield [node, parent];
    if (node !== root && !enter(node, parent)) continue;
    for (const key of sourceCode.visitorKeys[node.type] ?? []) {
      const child = node[key];
      for (const next of Array.isArray(child) ? child : [child]) {
        if (next && typeof next.type === "string") pending.push([next, node]);
      }
    }
  }
}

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
    // A function that the initialiser only makes runs later, after hydration.
    const enter = (node, parent) => {
      if (node.type.startsWith("TS")) return VALUE_WRAPPERS.has(node.type);
      return !FUNCTIONS.has(node.type) || runsNow(node, parent);
    };
    // The browser global an expression reads, through the values and functions of this file that it uses.
    const browserRead = (root, seen = new Set()) => {
      if (seen.has(root) || seen.size > MOST_HELPERS) return null;
      seen.add(root);
      for (const [node, parent] of under(sourceCode, root, enter)) {
        if (node.type !== "Identifier" || !isReference(node, parent)) continue;
        const definition = definitionOf(node);
        if (!definition) {
          if (BROWSER_GLOBALS.has(node.name)) return node.name;
          const member = node.name === "globalThis" && parent.type === "MemberExpression" && parent.property.name;
          if (BROWSER_GLOBALS.has(member)) return member;
          continue;
        }
        const value = definition.type === "FunctionName" ? definition.node : definition.type === "Variable" && definition.node.init;
        if (!value || (FUNCTIONS.has(value.type) && !(value.body && (node === root || runsNow(node, parent))))) continue;
        const found = browserRead(value, seen);
        if (found) return found;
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

const isEmptyList = (node) =>
  node?.type === "TSAsExpression" ? isEmptyList(node.expression) : node?.type === "ArrayExpression" && node.elements.length === 0;

const failedReadAsEmpty = {
  meta: {
    type: "problem",
    schema: [],
    messages: { empty: "A failed read must not look like an empty list. Keep the failure, and show that the read failed." },
  },
  create(context) {
    const { sourceCode } = context;
    const sameFunction = (node) => !FUNCTIONS.has(node.type);
    const reportEmptyReturns = (body) => {
      for (const [node] of under(sourceCode, body, sameFunction)) {
        if (node.type === "ReturnStatement" && isEmptyList(node.argument)) context.report({ node, messageId: "empty" });
      }
    };
    return {
      "CallExpression[callee.property.name='catch'] > :function.arguments:first-child"(handler) {
        if (isEmptyList(handler.body)) context.report({ node: handler.body, messageId: "empty" });
        else if (handler.body.type === "BlockStatement") reportEmptyReturns(handler.body);
      },
      CatchClause(node) {
        for (const [inner] of under(sourceCode, node.parent.block, sameFunction)) {
          if (inner.type === "AwaitExpression") return reportEmptyReturns(node.body);
        }
      },
    };
  },
};

// A fixed small image has one file per pixel density. A filling or wide one has many.
const IMAGE = "JSXOpeningElement[name.name=/Image$/]:not(:has(> JSXAttribute[name.name='sizes'])):not(:has(> JSXSpreadAttribute))";
const imageSizes = selectorRule(
  [
    `${IMAGE}:has(> JSXAttribute[name.name='fill']:not(:has(Literal[value=false])))`,
    `${IMAGE}:has(> JSXAttribute[name.name='priority']):has(JSXAttribute[name.name='width'] Literal[value>=400])`,
  ].join(", "),
  "Give this image a sizes value. Without one a phone downloads the desktop file.",
);

const scriptSource = selectorRule(
  "JSXOpeningElement[name.name='script']:has(> JSXAttribute[name.name='src']):not(:has(> JSXAttribute[name.name='async']:not(:has(Literal[value=false]))))",
  "React runs a script tag after a client navigation only when it is async. Give it async, or load it with next/script.",
);

const PLACE_ID = "/^(venue|pub|place)Id$/";
const ID_VALUE = `:matches(MemberExpression[computed=false][property.name=${PLACE_ID}], ChainExpression[expression.computed=false][expression.property.name=${PLACE_ID}], Identifier[name=${PLACE_ID}])`;
const idAsLabel = selectorRule(
  [
    `:matches(JSXElement, JSXFragment) > JSXExpressionContainer > ${ID_VALUE}`,
    `:matches(JSXElement, JSXFragment) > JSXExpressionContainer > LogicalExpression > ${ID_VALUE}`,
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

const DATE_PARTS = new Set(["hour", "minute", "second", "day", "weekday", "month", "year", "dateStyle", "timeStyle", "hour12"]);
const keyOf = (property) => (property.type === "Property" ? (property.key.name ?? property.key.value) : null);
// Options that are not written here may name the zone.
const namesZone = (options) =>
  options !== undefined &&
  (options.type !== "ObjectExpression" || options.properties.some((property) => property.type !== "Property" || keyOf(property) === "timeZone"));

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
        if (!namesZone(node.arguments[1])) context.report({ node, messageId: "zone" });
      },
      // A number has toLocaleString too. Options with a date part show that this is a date.
      "CallExpression[callee.property.name='toLocaleString']"(node) {
        const options = node.arguments[1];
        const dated = options?.type === "ObjectExpression" && options.properties.some((property) => DATE_PARTS.has(keyOf(property)));
        if (dated && !namesZone(options)) context.report({ node, messageId: "zone" });
      },
      ":matches(NewExpression, CallExpression)[callee.object.name='Intl'][callee.property.name='DateTimeFormat']"(node) {
        if (!namesZone(node.arguments[1])) context.report({ node, messageId: "zone" });
      },
    };
  },
};

const nodeEnvProduction = selectorRule(
  "BinaryExpression[operator=/^[!=]==?$/]:has(> MemberExpression[object.property.name='env']:matches([property.name='NODE_ENV'], [property.value='NODE_ENV'])):has(> Literal[value='production'])",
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
    files: [`app/admin/**/*.${SOURCE}`, "components/business/BusinessRequests.tsx"],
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

/**
 * What is wrong with the shape of eslint-suppressions.json.
 * @param {Record<string, Record<string, { count: number }>>} suppressions
 */
export function suppressionErrors(suppressions) {
  const errors = [];
  for (const [file, rules] of Object.entries(suppressions)) {
    for (const [rule, entry] of Object.entries(rules)) {
      if (!Object.hasOwn(PAST_BUG_RULES, rule.replace(/^past-bug\//, ""))) {
        errors.push(`eslint-suppressions.json may not suppress ${rule} in ${file}. Fix the code.`);
      } else if (!Number.isInteger(entry?.count) || entry.count < 1) {
        errors.push(`eslint-suppressions.json holds a count for ${rule} in ${file} that is not a whole number above zero.`);
      }
    }
  }
  return errors;
}

/**
 * The counts that are higher than on the base revision. A key is a file and a check.
 * @param {Record<string, number>} before
 * @param {Record<string, number>} after
 * @param {Record<string, string>} renamed the new path of a file to its old path
 */
export function ratchetErrors(before, after, renamed = {}) {
  const errors = [];
  for (const [key, count] of Object.entries(after)) {
    const [file, check] = key.split("\t");
    const allowed = before[key] ?? before[`${renamed[file]}\t${check}`] ?? 0;
    if (!(count <= allowed)) errors.push(`${file}: ${check} is allowed at ${count} sites, and the base revision allows ${allowed}. Fix the new site.`);
  }
  return errors;
}
