import type { RequestHandler } from 'express';
import { and, desc, eq } from 'drizzle-orm';
import type { Server as SocketIOServer } from 'socket.io';
import type { ZodTypeAny } from 'zod';
import {
  MAX_BATCH_SCAN_SIZE,
  SOCKET_EVENTS,
  type BatchScanItemResult,
  type ScanSubmission,
} from '@barcode-stocktake/shared';
import type { AppDatabase } from '../db/client';
import { scanEvents, stocktakeSessions } from '../db/schema';
import { AppError } from '../middleware/errorHandler';
import {
  acceptLateScans,
  countForScan,
  getLiveCounts,
  listLateScans,
  recordScan,
  recordScanBatch,
  rejectLateScans,
  type RecordScanResult,
} from '../services/scan.service';
import {
  persistVarianceReportSnapshot,
  reportForSession,
  toCsv,
  toXlsx,
} from '../services/varianceReport.service';

function getSessionOrThrow(db: AppDatabase, id: number) {
  const session = db.select().from(stocktakeSessions).where(eq(stocktakeSessions.id, id)).get();
  if (!session) {
    throw new AppError(`Conteo ${id} no encontrado (not found)`, 404);
  }
  return session;
}

function emitCountUpdate(
  io: SocketIOServer | undefined,
  sessionId: number,
  result: RecordScanResult,
) {
  io?.to(`session:${sessionId}`).emit(SOCKET_EVENTS.COUNT_UPDATE, {
    sessionId,
    productId: result.productId,
    barcode: result.scanEvent.barcode,
    newCount: result.newCount,
    lastScan: {
      clientScanId: result.scanEvent.clientScanId,
      scannedAt: result.scanEvent.scannedAt,
      deviceLabel: result.scanEvent.deviceLabel,
    },
  });
}

export function submitScan(db: AppDatabase, io?: SocketIOServer): RequestHandler {
  return (req, res, next) => {
    try {
      const id = Number(req.params.id);
      getSessionOrThrow(db, id);

      const submission = req.body as ScanSubmission;
      const result = recordScan(db, id, submission, req.user?.id ?? null);
      if (result.status === 'accepted') {
        emitCountUpdate(io, id, result);
      }
      res
        .status(result.status === 'accepted' ? 201 : result.status === 'late' ? 202 : 200)
        .json({ status: result.status });
    } catch (err) {
      next(err);
    }
  };
}

export function submitScanBatch(
  db: AppDatabase,
  io: SocketIOServer | undefined,
  itemSchema: ZodTypeAny,
): RequestHandler {
  return (req, res, next) => {
    try {
      const id = Number(req.params.id);
      getSessionOrThrow(db, id);

      const { scans } = req.body as { scans: unknown[] };
      if (scans.length > MAX_BATCH_SCAN_SIZE) {
        next(new AppError(`Batch too large (max ${MAX_BATCH_SCAN_SIZE} scans per request)`, 400));
        return;
      }

      // Results keep the order of the request: the phone matches them by position.
      const slots: (BatchScanItemResult | ScanSubmission)[] = scans.map((raw) => {
        const parsed = itemSchema.safeParse(raw);
        if (parsed.success) return parsed.data as ScanSubmission;
        const clientScanId =
          raw && typeof (raw as { clientScanId?: unknown }).clientScanId === 'string'
            ? (raw as { clientScanId: string }).clientScanId
            : '';
        return {
          clientScanId,
          status: 'error' as const,
          error: 'Escaneo no válido (revisa el código, la cantidad o el nombre).',
        };
      });
      const valid = slots.filter((slot): slot is ScanSubmission => !('status' in slot));

      const { results: validResults, accepted } = recordScanBatch(
        db,
        id,
        valid,
        req.user?.id ?? null,
      );
      accepted.forEach((result) => emitCountUpdate(io, id, result));

      let cursor = 0;
      const results = slots.map((slot) => ('status' in slot ? slot : validResults[cursor++]!));
      res.json({ results });
    } catch (err) {
      next(err);
    }
  };
}

export function listScans(db: AppDatabase): RequestHandler {
  return (req, res, next) => {
    try {
      const id = Number(req.params.id);
      getSessionOrThrow(db, id);
      const scans = db
        .select()
        .from(scanEvents)
        .where(eq(scanEvents.sessionId, id))
        .orderBy(desc(scanEvents.scannedAt))
        .all();
      res.json({ scans });
    } catch (err) {
      next(err);
    }
  };
}

export function getCounts(db: AppDatabase): RequestHandler {
  return (req, res, next) => {
    try {
      const id = Number(req.params.id);
      getSessionOrThrow(db, id);
      res.json({ counts: getLiveCounts(db, id) });
    } catch (err) {
      next(err);
    }
  };
}

export function voidScan(db: AppDatabase, io?: SocketIOServer): RequestHandler {
  return (req, res, next) => {
    try {
      const id = Number(req.params.id);
      const session = getSessionOrThrow(db, id);
      if (session.status === 'completed') {
        next(new AppError('Este conteo está cerrado; ya no se pueden borrar escaneos.', 409));
        return;
      }

      const scanId = Number(req.params.scanId);
      // Only a scan from this count; a closed count's scans can't be removed through another one.
      const deleted = db
        .delete(scanEvents)
        .where(and(eq(scanEvents.id, scanId), eq(scanEvents.sessionId, id)))
        .returning()
        .get();
      if (!deleted) {
        next(new AppError(`Scan ${scanId} not found`, 404));
        return;
      }

      const newCount = countForScan(db, id, deleted.productId, deleted.barcode);
      io?.to(`session:${id}`).emit(SOCKET_EVENTS.COUNT_UPDATE, {
        sessionId: id,
        productId: deleted.productId,
        barcode: deleted.barcode,
        newCount,
        lastScan: {
          clientScanId: deleted.clientScanId,
          scannedAt: deleted.scannedAt,
          deviceLabel: deleted.deviceLabel,
        },
      });

      res.status(204).send();
    } catch (err) {
      next(err);
    }
  };
}

export function getVarianceReport(db: AppDatabase): RequestHandler {
  return (req, res, next) => {
    try {
      const id = Number(req.params.id);
      res.json({ report: reportForSession(db, getSessionOrThrow(db, id)) });
    } catch (err) {
      next(err);
    }
  };
}

export function exportVarianceReport(db: AppDatabase): RequestHandler {
  return (req, res, next) => {
    try {
      const id = Number(req.params.id);
      const report = reportForSession(db, getSessionOrThrow(db, id));
      const csv = toCsv(report);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="reporte-diferencias-conteo-${id}.csv"`,
      );
      res.send(csv);
    } catch (err) {
      next(err);
    }
  };
}

export function exportVarianceReportXlsx(db: AppDatabase): RequestHandler {
  return async (req, res, next) => {
    try {
      const id = Number(req.params.id);
      const session = getSessionOrThrow(db, id);
      const buffer = await toXlsx(db, reportForSession(db, session), session.name);
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      );
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="reporte-inventario-conteo-${id}.xlsx"`,
      );
      res.send(buffer);
    } catch (err) {
      next(err);
    }
  };
}

export function getLateScans(db: AppDatabase): RequestHandler {
  return (req, res, next) => {
    try {
      const id = Number(req.params.id);
      getSessionOrThrow(db, id);
      res.json({ scans: listLateScans(db, id) });
    } catch (err) {
      next(err);
    }
  };
}

/**
 * Supervisor decision: count late scans (e.g. from a phone that was offline when the count
 * closed). Regenerates the stored variance report so it reflects the accepted scans.
 */
export function acceptLate(db: AppDatabase, io?: SocketIOServer): RequestHandler {
  return (req, res, next) => {
    try {
      const id = Number(req.params.id);
      getSessionOrThrow(db, id);
      const { scanIds } = req.body as { scanIds: number[] };
      const accepted = acceptLateScans(db, id, scanIds);
      if (accepted > 0) {
        persistVarianceReportSnapshot(db, id);
        io?.to(`session:${id}`).emit(SOCKET_EVENTS.EXPECTED_QTY_UPDATED, { sessionId: id });
      }
      res.json({ accepted });
    } catch (err) {
      next(err);
    }
  };
}

/** Supervisor decision: discard late scans that should not count. The report is unchanged. */
export function rejectLate(db: AppDatabase): RequestHandler {
  return (req, res, next) => {
    try {
      const id = Number(req.params.id);
      getSessionOrThrow(db, id);
      const { scanIds } = req.body as { scanIds: number[] };
      res.json({ rejected: rejectLateScans(db, id, scanIds) });
    } catch (err) {
      next(err);
    }
  };
}
