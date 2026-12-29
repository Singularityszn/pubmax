// Each rule here refuses a construct that broke the product before. No site in
// the tree breaks one, so each rule is a plain error with no list of old sites.

const selectorRule = (selector, message) => ({
  meta: { type: "problem", schema: [], messages: { refused: message } },
  create: (context) => ({ [selector]: (node) => context.report({ node, messageId: "refused" }) }),
});

// A filling image, or a wide one that loads first, costs a phone the most without
// sizes. A wide image that loads late is not refused: the tree has several.
// An icon takes fill as a colour, so only a bare or true fill is a filling image.
const IMAGE = "JSXOpeningElement[name.name=/Image$/]:not(:has(> JSXAttribute[name.name=/^(sizes|unoptimized)$/])):not(:has(> JSXSpreadAttribute))";
const imageSizes = selectorRule(
  [
    `${IMAGE}:has(> JSXAttribute[name.name='fill']:matches(:not([value]), [value.expression.value=true]))`,
    `${IMAGE}:has(> JSXAttribute[name.name=/^(priority|preload)$/]:not([value.expression.value=false])):has(> JSXAttribute[name.name='width']:matches([value.expression.value>=400], [value.value=/^([4-9]\\d\\d|\\d{4,})$/]))`,
  ].join(", "),
  "Give this image a sizes value. Without one a phone downloads the desktop file.",
);

const scriptSource = selectorRule(
  "JSXOpeningElement[name.name='script']:has(> JSXAttribute[name.name='src']):not(:has(> JSXSpreadAttribute)):not(:has(> JSXAttribute[name.name='async']:not(:has(Literal[value=false]))))",
  "React runs a script tag after a client navigation only when it is async. Give it async, or load it with next/script.",
);

const PLACE_ID = "/^(venue|pub|place)Id$/";
const ID_VALUE = `:matches(MemberExpression[computed=false][property.name=${PLACE_ID}], ChainExpression[expression.computed=false][expression.property.name=${PLACE_ID}], Identifier[name=${PLACE_ID}])`;
// The text of an element, or a label that a person reads or hears.
const SHOWN = ":matches(:matches(JSXElement, JSXFragment) > JSXExpressionContainer, JSXAttribute[name.name=/^(alt|aria-label|title)$/] > JSXExpressionContainer)";
const idAsLabel = selectorRule(
  // `name ?? id` and `drop && drop.id` can show the id. `id && <Card />` shows nothing of it.
  // Only one level is read: a deeper guard is as often a test as a value.
  [
    `${SHOWN} > ${ID_VALUE}`,
    `${SHOWN} > LogicalExpression > ${ID_VALUE}.right`,
    `${SHOWN} > LogicalExpression[operator!='&&'] > ${ID_VALUE}.left`,
  ].join(", "),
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
