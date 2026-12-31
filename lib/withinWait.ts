const WAIT_MS = 2_000;

/** The answer of a read, or `otherwise` when it fails or takes too long. The page never waits longer for a price. */
export async function withinWait<Answer>(read: Promise<Answer>, otherwise: Answer): Promise<Answer> {
  let timer: ReturnType<typeof setTimeout>;
  const tooLong = new Promise<Answer>((resolve) => {
    timer = setTimeout(resolve, WAIT_MS, otherwise);
  });
  return Promise.race([read.catch(() => otherwise), tooLong]).finally(() => clearTimeout(timer));
}
