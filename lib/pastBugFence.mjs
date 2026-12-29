// Each rule here refuses a construct that broke the product before. No site in
// the tree breaks one, so each rule is a plain error with no list of old sites.

const selectorRule = (selector, message) => ({
  meta: { type: "problem", schema: [], messages: { refused: message } },
  create: (context) => ({ [selector]: (node) => context.report({ node, messageId: "refused" }) }),
});

// A fixed small image has one file per pixel density. A filling or wide one has many.
// An icon takes fill as a colour, which is a string.
const IMAGE = "JSXOpeningElement[name.name=/Image$/]:not(:has(> JSXAttribute[name.name='sizes'])):not(:has(> JSXSpreadAttribute))";
const imageSizes = selectorRule(
  [
    `${IMAGE}:has(> JSXAttribute[name.name='fill']:not([value.type='Literal']):not(:has(Literal[value=false])))`,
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
// The text of an element, or a label that a person reads or hears.
const SHOWN = ":matches(:matches(JSXElement, JSXFragment) > JSXExpressionContainer, JSXAttribute[name.name=/^(alt|aria-label|title)$/] > JSXExpressionContainer)";
const idAsLabel = selectorRule(
  // `name ?? id` shows the id when the name is missing. `id && <Card />` shows nothing of it.
  [`${SHOWN} > ${ID_VALUE}`, `${SHOWN} > LogicalExpression[operator!='&&'] > ${ID_VALUE}`].join(", "),
  "This shows an internal id to a person. Show the name of the place.",
);

const SOURCE = "{js,jsx,mjs,cjs,ts,tsx}";

export const PAST_BUG_FENCE_CONFIG = [
  {
    files: [`app/**/*.${SOURCE}`, `components/**/*.${SOURCE}`],
    plugins: { "past-bug": { rules: { "image-sizes": imageSizes, "script-source": scriptSource, "id-as-label": idAsLabel } } },
    rules: { "past-bug/image-sizes": "error", "past-bug/script-source": "error", "past-bug/id-as-label": "error" },
  },
  {
    // A moderator works with ids.
    files: [`app/admin/**/*.${SOURCE}`, "components/business/BusinessRequests.tsx"],
    rules: { "past-bug/id-as-label": "off" },
  },
];
