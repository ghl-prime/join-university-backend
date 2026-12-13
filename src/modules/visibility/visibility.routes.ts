import { Router } from 'express';

import { requireRole } from '@/core/middleware/auth.js';

import { createConnectionsRoutes } from './connections/routes.js';
import type { ConnectionsService } from './connections/service.js';
import { createVisibilityController } from './visibility.controller.js';
import type { VisibilityService } from './visibility.service.js';

/**
 * /api/v1/admin/visibility — there is deliberately no public endpoint for this module.
 *
 * Mounted behind `requireAuth` + `requireRole('editor')`. Manual result entry is open to editors; everything else
 * (reports, questions, runs, schedule, provider status) needs `admin` or higher.
 */
export const createVisibilityRoutes = (
  getService: () => VisibilityService,
  getConnections?: () => ConnectionsService,
): Router => {
  const c = createVisibilityController(getService);
  return (
    Router()
      // Editor+
      .post('/results/manual', c.addManualResult)
      // Admin+ from here on
      .use(requireRole('admin'))
      .use('/connections', getConnections ? createConnectionsRoutes(getConnections) : Router())
      .get('/overview', c.overview)
      .get('/providers', c.providers)
      .get('/schedule', c.getSchedule)
      .put('/schedule', c.updateSchedule)
      .get('/questions', c.listQuestions)
      .post('/questions', c.createQuestion)
      .post('/questions/seed-starter', c.seedStarter)
      .patch('/questions/:id', c.updateQuestion)
      .get('/questions/:id/history', c.history)
      .get('/runs', c.listRuns)
      .get('/runs/current', c.currentRun)
      .post('/runs', c.startRun)
      .get('/runs/:id', c.getRun)
      .post('/runs/:id/pause', c.pauseRun)
      .post('/runs/:id/resume', c.resumeRun)
      .post('/runs/:id/cancel', c.cancelRun)
      .get('/reports/latest', c.latest)
      .get('/reports/trends', c.trends)
      .get('/reports/competitors', c.competitors)
  );
};
