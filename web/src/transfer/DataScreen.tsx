import { useState } from 'react';
import { getDb, saveRows, stampNow } from '../data/app-data';
import { exportData, importFile, type ImportResult } from '../data/transfer';

/**
 * Gegevens (fase 5): alles exporteren als JSON (één bestand) of CSV (ZIP met één CSV per
 * tabel, voor Excel), en een export weer importeren. Werkt offline: leest en schrijft de
 * lokale database; geïmporteerde rijen gaan met de volgende sync naar de server.
 */
export function DataScreen({ onBack }: { onBack: () => void }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);

  async function run(task: () => Promise<void>) {
    setBusy(true);
    setError(null);
    setMessage(null);
    setResult(null);
    try {
      await task();
    } catch (e) {
      // Nooit stil (OFFLINE-BUGS.md punt 4): toon wat er misging.
      setError(e instanceof Error ? `${e.name}: ${e.message}` : 'Onbekende fout.');
    } finally {
      setBusy(false);
    }
  }

  const doExport = (format: 'json' | 'csv') =>
    run(async () => {
      const out = await exportData(await getDb(), format, await stampNow());
      const url = URL.createObjectURL(
        new Blob([out.bytes.slice().buffer as ArrayBuffer], { type: out.mime }),
      );
      const a = document.createElement('a');
      a.href = url;
      a.download = out.fileName;
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      setMessage(`${out.fileName} gemaakt (${out.rows} rijen).`);
    });

  const doImport = (files: FileList | null) => {
    const list = files ? [...files] : [];
    if (list.length === 0) return;
    void run(async () => {
      const db = await getDb();
      let total: ImportResult = { written: 0, unchanged: 0, problems: [] };
      for (const f of list) {
        const r = await importFile(db, saveRows, f.name, new Uint8Array(await f.arrayBuffer()));
        total = {
          written: total.written + r.written,
          unchanged: total.unchanged + r.unchanged,
          problems: [...total.problems, ...r.problems],
        };
      }
      setResult(total);
    });
  };

  return (
    <main className="auth">
      <button className="link" onClick={onBack}>
        ← Terug
      </button>
      <h1>Gegevens</h1>

      <section className="card">
        <h2>Exporteren</h2>
        <p className="muted small">
          Alles op dit toestel, ook verwijderde rijen (zodat een import exact hetzelfde geeft).
        </p>
        <button className="primary" disabled={busy} onClick={() => void doExport('json')}>
          Exporteer JSON
        </button>
        <button className="secondary" disabled={busy} onClick={() => void doExport('csv')}>
          Exporteer CSV (Excel)
        </button>
      </section>

      <section className="card">
        <h2>Importeren</h2>
        <p className="muted small">
          Een JSON-export, de CSV-ZIP of losse CSV-bestanden (bv. sets.csv). Wat hier nieuwer is,
          blijft staan; dubbel importeren verandert niets.
        </p>
        <label className="secondary file-button">
          Bestand kiezen
          <input
            type="file"
            accept=".json,.zip,.csv,application/json,application/zip,text/csv"
            multiple
            disabled={busy}
            onChange={(e) => {
              doImport(e.currentTarget.files);
              e.currentTarget.value = '';
            }}
          />
        </label>
      </section>

      {busy && <p className="muted small">Bezig…</p>}
      {message && (
        <p className="small" role="status">
          {message}
        </p>
      )}
      {error && (
        <p className="error small" role="alert">
          Niet gelukt: {error}
        </p>
      )}
      {result && <ImportSummary result={result} />}
    </main>
  );
}

function ImportSummary({ result }: { result: ImportResult }) {
  return (
    <section className="card" role="status">
      <h2>Import</h2>
      <p>
        {result.written} rij(en) opgeslagen, {result.unchanged} ongewijzigd
        {result.problems.length > 0 ? `, ${result.problems.length} NIET geïmporteerd` : ''}.
      </p>
      {result.written > 0 && (
        <p className="muted small">Gaat mee met de volgende synchronisatie.</p>
      )}
      {result.problems.length > 0 && (
        <ul className="list">
          {result.problems.map((p, i) => (
            <li key={i} className="small">
              <strong className="error">
                {p.entity ?? 'Bestand'}
                {p.id ? ` ${p.id}` : ''}
              </strong>
              : {p.issues.map((x) => `${x.path ? `${x.path}: ` : ''}${x.message}`).join('; ')}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
