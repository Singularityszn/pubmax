type PlaywrightDistDirEnv = Readonly<Partial<Pick<NodeJS.ProcessEnv, "PW_NEXT_DIST_DIR">>>;

export function resolvePlaywrightNextDistDir(
  env: PlaywrightDistDirEnv = { PW_NEXT_DIST_DIR: process.env.PW_NEXT_DIST_DIR },
): string {
  return env.PW_NEXT_DIST_DIR ?? ".next-e2e";
}
