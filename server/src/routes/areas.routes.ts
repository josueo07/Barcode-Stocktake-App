import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import type { Server as SocketIOServer } from 'socket.io';
import { SOCKET_EVENTS } from '@barcode-stocktake/shared';
import type { AppDatabase } from '../db/client';
import { currentUser, supervisorOnly } from '../middleware/auth';
import { validateBody } from '../middleware/validateRequest';
import {
  areasOverview,
  createArea,
  deleteArea,
  listAreaEvents,
  listAreas,
  listScansForReview,
  markAreaDone,
  reopenArea,
  requestRecount,
  resolveReviewedScans,
  updateArea,
} from '../services/area.service';
import { getSessionStatus } from '../services/scan.service';
import { persistVarianceReportSnapshot } from '../services/varianceReport.service';

const areaName = z.string().trim().min(1).max(80);
const userId = z.number().int().positive().nullable();

const createAreaSchema = z.object({ name: areaName, assignedUserId: userId.optional() });
const updateAreaSchema = z
  .object({ name: areaName.optional(), assignedUserId: userId.optional() })
  .refine((v) => v.name !== undefined || v.assignedUserId !== undefined, 'Nada que cambiar');
const recountSchema = z.object({
  note: z.string().trim().max(200).nullable().optional(),
  assignedUserId: userId.optional(),
});
const reviewSchema = z.object({
  scanIds: z.array(z.number().int().positive()).min(1).max(1000),
  action: z.enum(['keep', 'exclude']),
});

type Handler = (
  req: Parameters<RequestHandler>[0],
  sessionId: number,
  areaId: number,
) => { status?: number; body?: unknown; changedCounts?: boolean };

/** Wraps a handler: parses ids, emits the socket refresh and passes errors along. */
function handle(fn: Handler, io?: SocketIOServer, notify = true): RequestHandler {
  return (req, res, next) => {
    try {
      const sessionId = Number(req.params.id);
      const areaId = Number(req.params.areaId);
      const result = fn(req, sessionId, areaId);
      if (notify) {
        io?.to(`session:${sessionId}`).emit(SOCKET_EVENTS.AREAS_UPDATED, { sessionId });
        if (result.changedCounts) {
          io?.to(`session:${sessionId}`).emit(SOCKET_EVENTS.EXPECTED_QTY_UPDATED, { sessionId });
        }
      }
      if (result.status === 204) res.status(204).send();
      else res.status(result.status ?? 200).json(result.body);
    } catch (err) {
      next(err);
    }
  };
}

/**
 * Delegation by areas. The leader (supervisor) creates, assigns, reassigns, reopens and asks
 * for recounts; a counter only sees their own areas and can mark them done.
 */
export function createAreasRouter(db: AppDatabase, io?: SocketIOServer): Router {
  const router = Router();

  router.get(
    '/:id/areas',
    handle(
      (req, sessionId) => {
        const user = currentUser(req);
        const areas = listAreas(db, sessionId, user);
        return {
          body: {
            areas,
            overview: user.role === 'supervisor' ? areasOverview(db, sessionId) : null,
          },
        };
      },
      io,
      false,
    ),
  );
  router.get(
    '/:id/areas/events',
    supervisorOnly,
    handle(
      (req, sessionId) => {
        const areaId = req.query.areaId !== undefined ? Number(req.query.areaId) : undefined;
        return { body: { events: listAreaEvents(db, sessionId, areaId) } };
      },
      io,
      false,
    ),
  );
  router.post(
    '/:id/areas',
    supervisorOnly,
    validateBody(createAreaSchema),
    handle(
      (req, sessionId) => ({
        status: 201,
        body: { area: createArea(db, sessionId, req.body, currentUser(req)) },
      }),
      io,
    ),
  );
  router.patch(
    '/:id/areas/:areaId',
    supervisorOnly,
    validateBody(updateAreaSchema),
    handle(
      (req, sessionId, areaId) => ({
        body: { area: updateArea(db, sessionId, areaId, req.body, currentUser(req)) },
      }),
      io,
    ),
  );
  router.delete(
    '/:id/areas/:areaId',
    supervisorOnly,
    handle((req, sessionId, areaId) => {
      deleteArea(db, sessionId, areaId, currentUser(req));
      return { status: 204 };
    }, io),
  );
  router.post(
    '/:id/areas/:areaId/done',
    handle(
      (req, sessionId, areaId) => ({
        body: { area: markAreaDone(db, sessionId, areaId, currentUser(req)) },
      }),
      io,
    ),
  );
  router.post(
    '/:id/areas/:areaId/reopen',
    supervisorOnly,
    handle(
      (req, sessionId, areaId) => ({
        body: { area: reopenArea(db, sessionId, areaId, currentUser(req)) },
      }),
      io,
    ),
  );
  router.post(
    '/:id/areas/:areaId/recount',
    supervisorOnly,
    validateBody(recountSchema),
    handle((req, sessionId, areaId) => {
      const result = requestRecount(db, sessionId, areaId, req.body, currentUser(req));
      return { body: result, changedCounts: result.excludedScans > 0 };
    }, io),
  );
  router.get(
    '/:id/review-scans',
    supervisorOnly,
    handle(
      (req, sessionId) => ({
        body: { scans: listScansForReview(db, sessionId, req.query.all === 'true') },
      }),
      io,
      false,
    ),
  );
  router.post(
    '/:id/review-scans',
    supervisorOnly,
    validateBody(reviewSchema),
    handle((req, sessionId) => {
      const { scanIds, action } = req.body as z.infer<typeof reviewSchema>;
      const changed = resolveReviewedScans(db, sessionId, scanIds, action);
      // A closed count's report is the saved copy: refresh it when the total changed.
      if (changed > 0 && action === 'exclude' && getSessionStatus(db, sessionId) === 'completed') {
        persistVarianceReportSnapshot(db, sessionId);
      }
      return { body: { changed }, changedCounts: action === 'exclude' && changed > 0 };
    }, io),
  );

  return router;
}
