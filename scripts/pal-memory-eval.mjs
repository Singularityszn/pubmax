#!/usr/bin/env node
// The Pal memory eval: what reaches the model, offline. It only ever seeds the
// process-memory stores.
delete process.env.SUPABASE_URL;
delete process.env.SUPABASE_SERVICE_ROLE_KEY;

const { runPalMemoryEval } = await import("../evals/pal/memory/runMemoryEval.ts");

function printFailures(scoreboard) {
  for (const persona of scoreboard.personas.filter((p) => !p.pass)) {
    const failed = [
      ...persona.typed.checks.map((c) => ({ ...c, surface: "typed" })),
      ...persona.voice.checks.map((c) => ({ ...c, surface: "voice" })),
    ].filter((c) => !c.pass);
    for (const check of failed) console.error(`${persona.id} ${check.surface} ${check.name}: ${check.detail}`);
    for (const probe of persona.probes.filter((p) => !p.answerable)) {
      console.error(`${persona.id} probe "${probe.ask}" is missing ${probe.missing.join(", ")}`);
    }
  }
}

try {
  const retrieval = await runPalMemoryEval({ writeScoreboard: true });
  console.log(JSON.stringify(retrieval.totals));
  printFailures(retrieval);
  if (!retrieval.totals.pass) process.exitCode = 1;
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
