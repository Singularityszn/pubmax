import type { Rule } from "eslint";

export const PLATFORM_OWNED: Record<string, string>;
export function envCoverageRule(documented: Iterable<string>, platformOwned?: Record<string, string>): Rule.RuleModule;
export const ENV_COVERAGE_FENCE_CONFIG: unknown[];
