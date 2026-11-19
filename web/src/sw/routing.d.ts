export declare const MATCH_OPTIONS: { ignoreVary: true };
export declare function route(
  request: { url: string; mode: string; method: string },
  origin: string,
): 'ignore' | 'network' | 'shell' | 'cache';
