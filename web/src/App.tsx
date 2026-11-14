import { useEffect, useState } from 'react';

type Health = { ok: boolean; core: string };

export function App() {
  const [health, setHealth] = useState<Health | 'offline' | null>(null);

  useEffect(() => {
    fetch('/api/health')
      .then((r) => r.json() as Promise<Health>)
      .then(setHealth)
      .catch(() => setHealth('offline'));
  }, []);

  return (
    <main>
      <h1>Krachttracker</h1>
      <p>
        API: {health === null ? '…' : health === 'offline' ? 'offline' : `ok (core ${health.core})`}
      </p>
    </main>
  );
}
