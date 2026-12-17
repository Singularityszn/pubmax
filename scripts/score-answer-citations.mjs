import { text } from "node:stream/consumers";
import { z } from "zod";

const args = process.argv.slice(2);
const london = args[0] === "--london";
if (london) args.shift();

const questions = london ? [
  "Where can I get a pint for under £5 in Islington?",
  "Which pub has the cheapest listed pint near Southwark station?",
  "How much is a pint of Guinness in Soho, London?",
  "Where can five people get a round for £25 or less in Camden?",
] : [
  "How much is a pint of Guinness in Liverpool?",
  "Which pubs list pints under £5 around Birmingham?",
  "What does a pint cost in Manchester?",
  "Where can I find pub prices in Glasgow?",
];
const engines = london ? ["ChatGPT", "Gemini", "Perplexity", "Copilot"] : ["ChatGPT", "Perplexity", "Google AI Overviews"];

// The reviewer opens the citation and verifies relevance. Store its clean URL
// in the London sheet so a second reviewer can check the same evidence.
const source = z.url({ protocol: /^https$/, hostname: /^pubmaxxing\.com$/ }).refine((value) => {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  return value === `https://pubmaxxing.com${url.pathname}`;
});
const rating = london
  ? z.union([z.enum(["no-link", "no-answer"]), z.strictObject({ cited: source })]).nullable()
  : z.enum(["cited", "no-link", "no-answer"]).nullable();
const sheet = z.strictObject({
  checkedOn: z.iso.date().refine((day) => day <= new Date().toISOString().slice(0, 10)),
  results: z.strictObject(Object.fromEntries(engines.map((engine) => [
    engine, z.strictObject(Object.fromEntries(questions.map((question) => [question, rating]))),
  ]))),
});

function template() {
  return {
    checkedOn: new Date().toISOString().slice(0, 10),
    results: Object.fromEntries(engines.map((engine) => [
      engine, Object.fromEntries(questions.map((question) => [question, null])),
    ])),
  };
}

function score({ checkedOn, results }) {
  const summary = engines.map((engine) => {
    const values = Object.values(results[engine]);
    const checked = values.filter((value) => value !== null).length;
    const cited = values.filter((value) => value === "cited" || value?.cited).length;
    return {
      engine, checked, cited,
      noLink: values.filter((value) => value === "no-link").length,
      noAnswer: values.filter((value) => value === "no-answer").length,
      pending: questions.length - checked,
      citationPercent: checked ? Math.round(1000 * cited / checked) / 10 : null,
    };
  });
  return london ? { checkedOn, scope: "London", summary } : { checkedOn, summary };
}

const help = `npm run --silent report:answer-citations -- --template > citations.json
npm run --silent report:answer-citations < citations.json

npm run --silent report:answer-citations -- --london --template > london.json
npm run --silent report:answer-citations -- --london < london.json

Check each question in a new conversation or search. Use one UTC date per sheet.
For London use UK English. Only count a source after you open the relevant public
page. Enter {"cited":"https://pubmaxxing.com/borough/islington"} with the actual
canonical link. Remove tracking parameters and fragments. The original UK sheet
takes "cited" after the same check.
Use "no-link" for an answer without a verified link, including a name alone.
Use "no-answer" when the engine shows no answer. Leave untested cells null.
Keep screenshots separately. Never paste prompts, responses or visitor data.`;

if (args.length === 1 && args[0] === "--template") {
  console.log(JSON.stringify(template(), null, 2));
} else if (args.length === 1 && args[0] === "--help") {
  console.log(help);
} else if (args.length || process.stdin.isTTY) {
  console.error(help);
  process.exitCode = 1;
} else {
  try {
    const input = sheet.parse(JSON.parse(await text(process.stdin)));
    console.log(JSON.stringify(score(input), null, 2));
  } catch {
    console.error("Invalid citation sheet. Use --template and the ratings in --help.");
    process.exitCode = 1;
  }
}
