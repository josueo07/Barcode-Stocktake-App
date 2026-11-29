import { useCallback, useEffect, useRef, useState } from 'react';
import type { ScanEvent } from '@barcode-stocktake/shared';
import { acceptLateScans, listLateScans, rejectLateScans } from '../../api/scans';
import { ErrorBanner } from '../common/ErrorBanner';

interface LateScansPanelProps {
  focusOnLoad?: boolean;
  sessionId: number;
  onAccepted: () => void;
}

/**
 * Scans that reached the server after the count was closed (usually a phone that was offline).
 * They are not in the totals until the supervisor accepts them.
 */
export function LateScansPanel({ sessionId, onAccepted, focusOnLoad }: LateScansPanelProps) {
  const [scans, setScans] = useState<ScanEvent[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const region = useRef<HTMLElement>(null);
  const hasScans = scans.length > 0;
  useEffect(() => {
    if (focusOnLoad && hasScans) region.current?.scrollIntoView?.({ block: 'start' });
  }, [focusOnLoad, hasScans]);

  const refresh = useCallback(async () => {
    try {
      setScans(await listLateScans(sessionId));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudieron cargar los escaneos tardíos');
    }
  }, [sessionId]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const accept = async (ids: number[]) => {
    setIsSaving(true);
    try {
      await acceptLateScans(sessionId, ids);
      await refresh();
      onAccepted();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudieron aceptar');
    } finally {
      setIsSaving(false);
    }
  };

  const reject = async (ids: number[]) => {
    setIsSaving(true);
    try {
      await rejectLateScans(sessionId, ids);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudieron descartar');
    } finally {
      setIsSaving(false);
    }
  };

  if (scans.length === 0 && !error) return null;

  return (
    <section ref={region} className="late-scans" id="escaneos-tardios">
      <h2>Escaneos después del cierre ({scans.length})</h2>
      <p>
        Llegaron al servidor después de cerrar el conteo y no están en los totales. Acéptalos si se
        hicieron antes del cierre (por ejemplo, un teléfono que estaba sin Wi‑Fi). Descártalos si no
        deben contar; se borran y no cambian el reporte.
      </p>
      {error && <ErrorBanner message={error} />}
      {scans.length > 0 && (
        <>
          <button type="button" disabled={isSaving} onClick={() => accept(scans.map((s) => s.id))}>
            Aceptar todos
          </button>
          <table>
            <thead>
              <tr>
                <th>Código</th>
                <th>Cant.</th>
                <th>Escaneado</th>
                <th>Equipo</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {scans.map((s) => (
                <tr key={s.id}>
                  <td>{s.barcode}</td>
                  <td>{s.quantity}</td>
                  <td>{new Date(s.scannedAt).toLocaleString('es-PR')}</td>
                  <td>{s.deviceLabel ?? ''}</td>
                  <td>
                    <button
                      type="button"
                      className="link-button"
                      disabled={isSaving}
                      onClick={() => accept([s.id])}
                    >
                      Aceptar
                    </button>{' '}
                    <button
                      type="button"
                      className="link-button"
                      disabled={isSaving}
                      onClick={() => reject([s.id])}
                    >
                      Descartar
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </section>
  );
}
