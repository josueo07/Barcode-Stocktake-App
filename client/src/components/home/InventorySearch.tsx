import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import type { Product, StocktakeSession } from '@barcode-stocktake/shared';
import { suggestProducts } from '../../api/products';
import { Icon } from '../common/Icon';

const fold = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase('es');

export function InventorySearch({
  sessions,
  isSupervisor,
}: {
  sessions: StocktakeSession[];
  isSupervisor: boolean;
}) {
  const [input, setInput] = useState('');
  const query = input.trim();
  const [catalog, setCatalog] = useState<{
    query: string;
    rows: Product[];
    failed?: boolean;
  } | null>(null);
  const names = useMemo(
    () => sessions.map((session) => ({ session, name: fold(session.name) })),
    [sessions],
  );
  const foldedQuery = fold(query);
  const matches = query ? names.filter((row) => row.name.includes(foldedQuery)).slice(0, 5) : [];

  useEffect(() => {
    if (query.length < 2) return;
    let current = true;
    const timer = setTimeout(() => {
      suggestProducts(query)
        .then((rows) => {
          if (current) setCatalog({ query, rows });
        })
        .catch(() => {
          if (current) setCatalog({ query, rows: [], failed: true });
        });
    }, 160);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [query]);

  const result = catalog?.query === query ? catalog : null;
  return (
    <div className="jr-search">
      <label>
        <Icon name="search" size={19} />
        <input
          type="search"
          aria-label="Buscar inventarios o productos"
          placeholder="Buscar inventarios o productos…"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setInput('');
          }}
        />
      </label>
      {query && (
        <div className="jr-results" aria-live="polite">
          {matches.map(({ session }) => (
            <Link
              className="jr-row"
              key={session.id}
              to={`/sessions/${session.id}${!isSupervisor && session.status === 'active' ? '/scan' : ''}`}
            >
              <Icon name="clipboard" />
              <span>
                {session.name}
                <small>Inventario</small>
              </span>
              <Icon name="chevron" size={15} />
            </Link>
          ))}
          {result?.rows.map((p) => (
            <div className="jr-row" key={p.id}>
              <Icon name="boxes" />
              <span>
                {p.name}
                <small>
                  {p.barcode} · SKU {p.sku}
                </small>
              </span>
            </div>
          ))}
          {query.length >= 2 && !result && <p>Buscando productos…</p>}
          {result?.failed && <p>El catálogo no está disponible en este momento.</p>}
          {!matches.length &&
            !result?.failed &&
            (query.length < 2 || result?.rows.length === 0) && (
              <p>
                {query.length < 2
                  ? 'Escribe otra letra para buscar productos.'
                  : 'Sin coincidencias.'}
              </p>
            )}
        </div>
      )}
    </div>
  );
}
