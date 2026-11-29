import { Router } from 'express';
import { z } from 'zod';
import type { Server as SocketIOServer } from 'socket.io';
import type { AppDatabase } from '../db/client';
import { supervisorOnly } from '../middleware/auth';
import { validateBody } from '../middleware/validateRequest';
import {
  exportVarianceReport,
  exportVarianceReportXlsx,
  acceptLate,
  rejectLate,
  getCounts,
  getLateScans,
  getVarianceReport,
  listScans,
  submitScan,
  submitScanBatch,
  voidScan,
} from '../controllers/scans.controller';

const scanSubmissionSchema = z.object({
  clientScanId: z.string().uuid(),
  barcode: z.string().trim().min(1).max(64),
  quantity: z.number().int().positive().max(100000).optional(),
  scannedAt: z.string(),
  deviceLabel: z.string().max(64).optional(),
  lot: z.string().trim().min(1).max(64).optional(),
  expiryDate: z
    .string()
    .regex(/^\d{4}-(0[1-9]|1[0-2])(-(0[1-9]|[12]\d|3[01]))?$/, 'Use AAAA-MM-DD o AAAA-MM')
    .optional(),
  unitCostCents: z.number().int().nonnegative().max(100_000_000).optional(),
  newProductName: z.string().trim().min(1).max(200).optional(),
  areaId: z.number().int().positive().optional(),
  areaRound: z.number().int().positive().max(10_000).optional(),
});

const acceptLateSchema = z.object({
  scanIds: z.array(z.number().int().positive()).min(1).max(1000),
});

/**
 * Each scan in a batch is validated on its own (in the controller), so one bad scan is
 * reported as an error for that scan instead of rejecting — and blocking — the whole batch.
 */
const batchScanSchema = z.object({
  scans: z.array(z.unknown()).min(1),
});

export function createScansRouter(db: AppDatabase, io?: SocketIOServer): Router {
  const router = Router();

  router.post('/:id/scans', validateBody(scanSubmissionSchema), submitScan(db, io));
  router.post(
    '/:id/scans/batch',
    validateBody(batchScanSchema),
    submitScanBatch(db, io, scanSubmissionSchema),
  );
  router.get('/:id/scans', listScans(db));
  router.get('/:id/counts', getCounts(db));
  router.delete('/:id/scans/:scanId', supervisorOnly, voidScan(db, io));
  router.get('/:id/late-scans', supervisorOnly, getLateScans(db));
  router.post(
    '/:id/late-scans/accept',
    supervisorOnly,
    validateBody(acceptLateSchema),
    acceptLate(db, io),
  );
  router.post(
    '/:id/late-scans/reject',
    supervisorOnly,
    validateBody(acceptLateSchema),
    rejectLate(db),
  );
  router.get('/:id/variance-report', supervisorOnly, getVarianceReport(db));
  router.get('/:id/variance-report/export', supervisorOnly, exportVarianceReport(db));
  router.get('/:id/variance-report/export.xlsx', supervisorOnly, exportVarianceReportXlsx(db));

  return router;
}
