export declare const REVOKE_PREFIXES: { readonly grants: 'grant:'; readonly tokens: 'token:' };

export interface RevokeStore {
  list(prefix: string): Promise<string[]>;
  deleteMany(keys: string[]): Promise<void>;
}

export declare function revokeAllOAuth(
  store: RevokeStore,
): Promise<{ grants: number; tokens: number }>;
