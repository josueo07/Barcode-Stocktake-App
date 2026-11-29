import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { v4 as uuidv4 } from 'uuid';
import type { CountUpdatePayload, SessionAreaWithProgress } from '@barcode-stocktake/shared';
import { SOCKET_EVENTS } from '@barcode-stocktake/shared';
import { BarcodeScanner } from '../components/scanner/BarcodeScanner';
import { CameraDeviceSelect } from '../components/scanner/CameraDeviceSelect';
import { RecentScansList } from '../components/scanner/RecentScansList';
import {
  ScanEntryPanel,
  type ProductLookup,
  type ScanEntryDetails,
} from '../components/scanner/ScanEntryPanel';
import { getProductByBarcode } from '../api/products';
import { listAreas } from '../api/areas';
import { areaStatusLabel } from '../lib/areas';
import '../styles/areas.css';
import { SyncStatusBanner } from '../components/scanner/SyncStatusBanner';
import { useSessionContext } from '../context/useSessionContext';
import { useAuth } from '../auth/AuthContext';
import { enqueueScan, getRecentScans, type QueuedScan } from '../db/offlineQueue';
import { getDeviceLabel } from '../lib/device';
import { useOfflineSync } from '../hooks/useOfflineSync';

export function ScanPage() {
  const { session, socket } = useSessionContext();
  const { user, isSupervisor } = useAuth();
  const syncState = useOfflineSync(session.id);
  const [searchParams] = useSearchParams();
  const areaParam = searchParams.get('area');
  const areaId = areaParam ? Number(areaParam) : null;
  // Null while loading; undefined when the list couldn't be loaded at all (offline, no copy).
  const [myAreas, setMyAreas] = useState<SessionAreaWithProgress[] | null | undefined>(null);

  const refreshAreas = useCallback(async () => {
    try {
      setMyAreas((await listAreas(session.id, user?.id)).areas);
    } catch {
      setMyAreas((current) => (current === null ? undefined : current));
    }
  }, [session.id, user?.id]);

  useEffect(() => {
    refreshAreas();
  }, [refreshAreas]);

  useEffect(() => {
    if (!socket) return undefined;
    socket.on(SOCKET_EVENTS.AREAS_UPDATED, refreshAreas);
    return () => {
      socket.off(SOCKET_EVENTS.AREAS_UPDATED, refreshAreas);
    };
  }, [socket, refreshAreas]);

  const area = areaId !== null ? myAreas?.find((a) => a.id === areaId) : undefined;
  const [recentScans, setRecentScans] = useState<QueuedScan[]>([]);
  const [deviceId, setDeviceId] = useState<string | undefined>();
  const [cameraRestartCount, setCameraRestartCount] = useState(0);
  const [lastConfirmed, setLastConfirmed] = useState<{ barcode: string; count: number } | null>(
    null,
  );

  const refreshRecent = useCallback(async () => {
    setRecentScans(await getRecentScans(session.id));
  }, [session.id]);

  useEffect(() => {
    refreshRecent();
  }, [refreshRecent]);

  useEffect(() => {
    if (!socket) return undefined;
    const handleCountUpdate = (payload: CountUpdatePayload) => {
      setLastConfirmed({ barcode: payload.barcode, count: payload.newCount });
      refreshRecent();
    };
    socket.on(SOCKET_EVENTS.COUNT_UPDATE, handleCountUpdate);
    return () => {
      socket.off(SOCKET_EVENTS.COUNT_UPDATE, handleCountUpdate);
    };
  }, [socket, refreshRecent]);

  // The scan waits here until the counter confirms quantity (and optional details).
  const [pending, setPending] = useState<{
    barcode: string;
    scannedAt: string;
    clientScanId: string;
  } | null>(null);
  const saveInProgress = useRef(false);
  const [typedBarcode, setTypedBarcode] = useState('');
  const [lookup, setLookup] = useState<{ status: ProductLookup; name: string | null }>({
    status: 'loading',
    name: null,
  });

  useEffect(() => {
    if (!pending) return undefined;
    let cancelled = false;
    setLookup({ status: 'loading', name: null });
    const timeout = new Promise<'timeout'>((resolve) => setTimeout(() => resolve('timeout'), 4000));
    Promise.race([getProductByBarcode(pending.barcode), timeout])
      .then((result) => {
        if (cancelled) return;
        if (result === 'timeout') setLookup({ status: 'unknown', name: null });
        else if (result) setLookup({ status: 'found', name: result.name });
        else setLookup({ status: 'new', name: null });
      })
      .catch(() => {
        if (!cancelled) setLookup({ status: 'unknown', name: null });
      });
    return () => {
      cancelled = true;
    };
  }, [pending]);

  const handleDecode = useCallback((barcode: string) => {
    // Ignore further decodes while a scan is waiting for confirmation.
    const scan = { barcode, scannedAt: new Date().toISOString(), clientScanId: uuidv4() };
    setPending((current) => current ?? scan);
  }, []);

  const handleSave = useCallback(
    async (details: ScanEntryDetails) => {
      if (!pending || saveInProgress.current) return;
      saveInProgress.current = true;
      try {
        await enqueueScan(
          session.id,
          {
            ...pending,
            deviceLabel: getDeviceLabel(),
            quantity: details.quantity,
            lot: details.lot,
            expiryDate: details.expiryDate,
            unitCostCents: details.unitCostCents,
            newProductName: details.newProductName,
            ...(areaId !== null ? { areaId } : {}),
            ...(area ? { areaRound: area.round } : {}),
          },
          user?.id,
        );
        setPending((current) => (current?.clientScanId === pending.clientScanId ? null : current));
      } finally {
        saveInProgress.current = false;
      }
      void refreshRecent().catch(() => undefined);
      void syncState.flushNow();
    },
    [pending, session.id, user?.id, refreshRecent, syncState, areaId, area],
  );

  const handleTypedSubmit = (e: FormEvent) => {
    e.preventDefault();
    // Accept the code as printed on the box: "8 01108 11003 1" → "801108110031".
    const typed = typedBarcode.trim();
    const code = /^[\d\s-]+$/.test(typed) ? typed.replace(/[\s-]/g, '') : typed;
    if (!code) return;
    setTypedBarcode('');
    handleDecode(code);
  };

  function restartScan() {
    setPending(null);
    setTypedBarcode('');
    setCameraRestartCount((count) => count + 1);
  }

  if (session.status !== 'active') {
    return (
      <p className="scan-page-inactive">
        Este conteo no está en curso. Un supervisor tiene que iniciarlo antes de escanear.
      </p>
    );
  }

  // Which area this phone is scanning in. A counter with areas must pick one; a reassigned or
  // finished area stops new scans here (what was already saved still syncs).
  let areaBlock: JSX.Element | null = null;
  if (areaId === null && !isSupervisor && myAreas && myAreas.length > 0) {
    areaBlock = (
      <div className="card area-card">
        <strong>¿En qué área estás?</strong>
        <div className="area-actions">
          {myAreas
            .filter((a) => a.status !== 'done')
            .map((a) => (
              <Link key={a.id} className="button-secondary area-pick" to={`?area=${a.id}`}>
                {a.name}
              </Link>
            ))}
        </div>
        <Link to="../areas">Ver mis áreas</Link>
      </div>
    );
  } else if (areaId !== null && myAreas && !area) {
    areaBlock = (
      <p className="empty-state">
        Esta área ya no está asignada a ti. Lo que escaneaste antes se conserva y se envía con tu
        nombre. <Link to="../areas">Ver mis áreas</Link>
      </p>
    );
  } else if (area && area.status === 'done' && !isSupervisor) {
    areaBlock = (
      <p className="empty-state">
        Terminaste {area.name}. Si falta algo, pide al líder que la reabra.{' '}
        <Link to="../areas">Ver mis áreas</Link>
      </p>
    );
  }

  return (
    <div className="scan-page">
      <SyncStatusBanner {...syncState} />
      {areaId !== null && (
        <div className="scan-area-banner">
          <span>
            Área: <strong>{area?.name ?? (myAreas ? 'ya no asignada' : `#${areaId}`)}</strong>
            {area && ` · ${areaStatusLabel(area)}`}
          </span>
          <Link to="../areas">Cambiar</Link>
        </div>
      )}
      {areaBlock ?? (
        <>
          <CameraDeviceSelect value={deviceId} onChange={setDeviceId} />
          <BarcodeScanner
            active
            onDecode={handleDecode}
            deviceId={deviceId}
            restartCount={cameraRestartCount}
          />
          {!pending && (
            <button type="button" className="button-secondary" onClick={restartScan}>
              Reiniciar cámara
            </button>
          )}
          {pending ? (
            <ScanEntryPanel
              key={pending.scannedAt}
              barcode={pending.barcode}
              productName={lookup.name}
              productLookup={lookup.status}
              costEnabled={session.costEnabled}
              onSave={handleSave}
              onCancel={restartScan}
            />
          ) : (
            <form className="typed-barcode-form" onSubmit={handleTypedSubmit}>
              <input
                inputMode="numeric"
                placeholder="Escribe el código"
                maxLength={64}
                aria-label="Escribir el código a mano"
                value={typedBarcode}
                onChange={(e) => setTypedBarcode(e.target.value)}
              />
              <button type="submit" disabled={!typedBarcode.trim()}>
                Usar
              </button>
            </form>
          )}
        </>
      )}
      {lastConfirmed && (
        <p className="last-scan-feedback">
          Último confirmado: <strong>{lastConfirmed.barcode}</strong>, total {lastConfirmed.count}
        </p>
      )}
      <h2>Últimos escaneos (este teléfono)</h2>
      <RecentScansList scans={recentScans} />
    </div>
  );
}
