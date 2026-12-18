/**
 * Lokale opslagfouten (database openen, lokale write, lezen): NOOIT stil. Elke fout komt in
 * de Console én in een blijvende melding in de UI, met de foutnaam (bv. UnknownError,
 * DatabaseClosedError). De lijst staat ook in localStorage, zodat de melding een herlaadbeurt
 * overleeft (IndexedDB kan juist de kapotte opslag zijn). Weg alleen als de gebruiker klikt.
 */
export type LocalOp = 'open' | 'write' | 'read';

export interface LocalError {
  readonly at: string;
  readonly op: LocalOp;
  readonly name: string;
  readonly message: string;
}

export const OP_LABEL: Record<LocalOp, string> = {
  open: 'Lokale database openen mislukt',
  write: 'Niet opgeslagen op dit toestel',
  read: 'Lokale gegevens lezen mislukt',
};

type KeyStore = Pick<Storage, 'getItem' | 'setItem'>;
const KEY = 'kt_local_errors';
const MAX = 20;

export function errorInfo(e: unknown): { name: string; message: string } {
  if (e instanceof Error || (typeof e === 'object' && e !== null && 'name' in e)) {
    const err = e as { name?: unknown; message?: unknown };
    return { name: String(err.name ?? 'Error'), message: String(err.message ?? '') };
  }
  return { name: 'Error', message: String(e) };
}

export function createErrorLog(
  storage: KeyStore | null,
  log: (...args: unknown[]) => void = console.error,
) {
  const load = (): LocalError[] => {
    try {
      const raw = storage?.getItem(KEY);
      return raw ? (JSON.parse(raw) as LocalError[]) : [];
    } catch {
      return [];
    }
  };
  let list = load();
  const listeners = new Set<(l: readonly LocalError[]) => void>();
  const save = () => {
    try {
      storage?.setItem(KEY, JSON.stringify(list));
    } catch {
      // localStorage vol/geblokkeerd: de melding staat nog wel in het geheugen en de Console.
    }
    for (const l of listeners) l(list);
  };

  return {
    list: (): readonly LocalError[] => list,
    add(op: LocalOp, e: unknown, at = new Date().toISOString()): LocalError {
      const entry = { at, op, ...errorInfo(e) };
      log(`[krachttracker] ${OP_LABEL[op]}: ${entry.name}`, e);
      list = [...list, entry].slice(-MAX);
      save();
      return entry;
    },
    clear() {
      list = [];
      save();
    },
    subscribe(fn: (l: readonly LocalError[]) => void): () => void {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
  };
}
