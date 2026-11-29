import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import type { Server as SocketIOServer } from 'socket.io';
import type { AppDatabase } from '../db/client';
import { supervisorOnly } from '../middleware/auth';
import { validateBody } from '../middleware/validateRequest';
import {
  addManualExpectedQuantity,
  createSession,
  deleteExpectedQuantity,
  deleteSession,
  getSession,
  getSessionInsights,
  getSessionsOverviewHandler,
  importSessionCsv,
  listExpectedQuantities,
  listSessions,
  updateSession,
} from '../controllers/sessions.controller';

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 15 * 1024 * 1024 } });

const createSessionSchema = z.object({
  name: z.string().min(1),
  notes: z.string().nullable().optional(),
  costEnabled: z.boolean().optional(),
});

const updateSessionSchema = z.object({
  name: z.string().min(1).optional(),
  notes: z.string().nullable().optional(),
  status: z.enum(['draft', 'active', 'completed']).optional(),
  costEnabled: z.boolean().optional(),
});

const manualExpectedQtySchema = z.object({
  barcode: z.string().trim().min(1).max(64),
  expectedQty: z.number().int().nonnegative(),
  name: z.string().trim().min(1).max(200).optional(),
  sku: z.string().trim().min(1).max(64).optional(),
});

export function createSessionsRouter(db: AppDatabase, io?: SocketIOServer): Router {
  const router = Router();

  router.get('/', listSessions(db));
  // Before '/:id' so "overview" isn't read as a session id.
  router.get('/overview', supervisorOnly, getSessionsOverviewHandler(db));
  router.post('/', supervisorOnly, validateBody(createSessionSchema), createSession(db));
  router.get('/:id', getSession(db));
  router.patch('/:id', supervisorOnly, validateBody(updateSessionSchema), updateSession(db, io));
  router.delete('/:id', supervisorOnly, deleteSession(db, io));
  router.get('/:id/summary', supervisorOnly, getSessionInsights(db));

  router.post('/:id/import-csv', supervisorOnly, upload.single('file'), importSessionCsv(db, io));
  router.get('/:id/expected-quantities', listExpectedQuantities(db));
  router.post(
    '/:id/expected-quantities',
    supervisorOnly,
    validateBody(manualExpectedQtySchema),
    addManualExpectedQuantity(db, io),
  );
  router.delete(
    '/:id/expected-quantities/:productId',
    supervisorOnly,
    deleteExpectedQuantity(db, io),
  );

  return router;
}
