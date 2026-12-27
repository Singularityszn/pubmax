import { text } from "node:stream/consumers";
import { z } from "zod";

const args = process.argv.slice(2);
const extended = args[0] === "--london-50";
const london = extended || args[0] === "--london";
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
// Keep the original four prompts in the same order for longitudinal comparisons.
if (extended) questions.push(
  "Which pubs near London Bridge station list pints under £5?",
  "Where can I get a cheap pint of lager near Waterloo station?",
  "What's the cheapest pint within a kilometre of Victoria station in London?",
  "Which pubs near King's Cross have Guinness for less than £7?",
  "Where can I find a pint under £5 near Liverpool Street station?",
  "What does a pint cost near Paddington station?",
  "Where can I get a cheap pint of cider near Stratford station in London?",
  "Which pub near Euston has the cheapest listed ale?",
  "How much is a pint of Guinness near Clapham Junction?",
  "Where can I get a pint for £5 or less near Brixton station?",
  "What's a typical price for a pint of Guinness in Shoreditch?",
  "Where's the cheapest pint of Guinness in Covent Garden?",
  "How much does a pint of Asahi cost in Soho?",
  "What is the median price of a pint of Guinness in Camden Town?",
  "Which pubs in Hackney sell pints of lager for less than £5?",
  "Where can I find a cheap pint of real ale in Greenwich?",
  "How much is a pint of cider in Peckham?",
  "Which pubs in Fulham list the price of a pint of Guinness?",
  "Where can I compare pint prices in Dalston?",
  "What's the cheapest listed pint in the City of London?",
  "Can four people get a round of pints for £20 in Southwark?",
  "Where could I buy five pints for £30 in Westminster?",
  "How much would a round of four Guinness cost in Soho?",
  "Which pubs in Hammersmith do a round of five pints for under £25?",
  "Where can six of us get a pint each for £30 in East London?",
  "What does a round of five lagers cost in Canary Wharf?",
  "Where can we book a pub for group drinks in Shoreditch?",
  "Which pubs near Bank are good for after-work drinks on a budget?",
  "Where can I get a quiet drink after work near Farringdon?",
  "Which pubs near London Bridge have happy hour on Thursdays?",
  "Where can I find weekday pint deals in Hackney?",
  "Which bars in Soho have early evening cocktail deals?",
  "Where can I get a discounted pint in Peckham before 7pm?",
  "Which pubs in Southwark have happy hour on Sundays?",
  "Where can I find a cheap pint on a Monday in West London?",
  "Which London pubs have a happy hour on craft beer?",
  "Where can I watch live football with a cheap pint in North London?",
  "Which pubs near Twickenham show live rugby and list pint prices?",
  "Where can I watch the cricket with a pint near London Bridge?",
  "Where can I get alcohol-free beer on draught in central London?",
  "Which pubs in Islington serve Guinness 0.0?",
  "Where can I compare alcohol-free beer prices in London?",
  "Which pubs in Brixton are good for a quiet date over drinks?",
  "Where can we sit outside for cheap drinks in East London?",
  "What's the median price of a pint in London this month?",
  "Which London borough has the cheapest typical pint?",
);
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
  return london ? { checkedOn, scope: extended ? "London 50" : "London", summary } : { checkedOn, summary };
}

const help = `npm run --silent report:answer-citations -- --template > citations.json
npm run --silent report:answer-citations < citations.json

npm run --silent report:answer-citations -- --london --template > london.json
npm run --silent report:answer-citations -- --london < london.json

npm run --silent report:answer-citations -- --london-50 --template > london-50.json
npm run --silent report:answer-citations -- --london-50 < london-50.json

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
