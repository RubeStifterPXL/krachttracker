export function generateEnrollCode(): string;
export function normalizeEnrollCode(input: string): string;
export function sha256Hex(text: string): Promise<string>;
export function hashEnrollCode(code: string): Promise<string>;
