export type PostDeploySmokeResult = {
  ok: boolean;
  checks: { path: string; status: number | null; ok: boolean; ms: number; problem?: string }[];
};
export function runPostDeploySmoke(options?: {
  fetchImpl?: typeof fetch;
  deploymentId?: string;
}): Promise<PostDeploySmokeResult>;
