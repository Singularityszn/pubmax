export type SupabaseCspOrigins = Readonly<{
  https: string;
  wss: string;
}>;

export type ContentSecurityPolicyEnv = Readonly<Record<string, string | undefined>>;

export type ContentSecurityPolicySources = {
  isDev: boolean;
  supabase: SupabaseCspOrigins | null;
  devSupabaseConnect: string | null;
};

export declare const CDN_DOCUMENT_INLINE_SCRIPT_SOURCE: string;
export declare function supabaseCspOriginsFromEnv(
  env: ContentSecurityPolicyEnv,
): SupabaseCspOrigins | null;
export declare function devSupabaseConnectOrigin(
  env: ContentSecurityPolicyEnv,
  isDev: boolean,
): string | null;
export declare function buildContentSecurityPolicy(
  sources: ContentSecurityPolicySources & { inlineScriptSource: string },
): string;
export declare function contentSecurityPolicySources(
  env: ContentSecurityPolicyEnv,
): ContentSecurityPolicySources;
export declare function cdnDocumentContentSecurityPolicy(
  env: ContentSecurityPolicyEnv,
): string;
