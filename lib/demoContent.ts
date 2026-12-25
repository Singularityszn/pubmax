// Switch for DEMO content (seeded pint drops, ambient presence counts).
//
// Demo seeds bootstrapped the product's surfaces while no real users existed,
// and every seeded row is labelled DEMO in the UI. But for a launch built on
// data honesty, seeded liveness ("2 spilling right now") is a credibility
// risk the moment real users arrive.
//
// Demo content is OPT-IN. It renders only where `NEXT_PUBLIC_DEMO_CONTENT=on`
// asks for it: local development, a keyless demo, or the e2e server. It used
// to be on unless a deployment set the literal value `off`, so one forgotten
// setting in Vercel put seeded activity in front of the public (launch plan,
// 1 November 2026).
//
// The flag is a public build-time env because the seeds render on both server
// and client surfaces and must agree.
export function demoContentEnabled(): boolean {
  return process.env.NEXT_PUBLIC_DEMO_CONTENT === "on";
}
