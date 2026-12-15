import { text } from "node:stream/consumers";
import { z } from "zod";

const questions = [
  "How much is a pint of Guinness in Liverpool?",
  "Which pubs list pints under £5 around Birmingham?",
  "What does a pint cost in Manchester?",
  "Where can I find pub prices in Glasgow?",
];
const engines = ["ChatGPT", "Perplexity", "Google AI Overviews"];

const rating = z.enum(["cited", "no-link", "no-answer"]).nullable();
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
    const cited = values.filter((value) => value === "cited").length;
    return {
      engine, checked, cited,
      noLink: values.filter((value) => value === "no-link").length,
      noAnswer: values.filter((value) => value === "no-answer").length,
      pending: questions.length - checked,
      citationPercent: checked ? Math.round(1000 * cited / checked) / 10 : null,
    };
  });
  return { checkedOn, summary };
}

const help = `npm run --silent report:answer-citations -- --template > citations.json
npm run --silent report:answer-citations < citations.json

Check each question in a new conversation or search. Use one UTC date per sheet.
Record "cited" only if a source opens a relevant public pubmaxxing.com page.
Use "no-link" for an answer without a verified link, including a name alone.
Use "no-answer" when the engine shows no answer. Leave untested cells null.
Keep screenshots separately. Never paste prompts, responses or visitor data.`;

const args = process.argv.slice(2);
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
