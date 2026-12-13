import { endpoint } from '@/core/http/endpoint.js';
import { currentUserId } from '@/core/middleware/auth.js';

import { presentRun, type VisibilityService } from './visibility.service.js';
import { visibilitySchemas } from './visibility.schema.js';

/** Handlers bound to a service (resolved lazily so importing the routes never builds providers or touches the DB). */
export const createVisibilityController = (getService: () => VisibilityService) => ({
  overview: endpoint({}, async () => ({ data: await getService().overview() })),
  providers: endpoint({}, async () => ({ data: await getService().providerStatuses() })),
  getSchedule: endpoint({}, async () => ({ data: await getService().getSchedule() })),
  updateSchedule: endpoint(visibilitySchemas.updateSchedule, async ({ body }) => ({
    message: 'Schedule saved',
    data: await getService().updateSchedule(body),
  })),

  listQuestions: endpoint(visibilitySchemas.listQuestions, async ({ query }) => {
    const { page, limit, ...filter } = query;
    const { items, total } = await getService().listQuestions(filter, { page, limit });
    return { data: items, meta: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) } };
  }),
  createQuestion: endpoint(visibilitySchemas.createQuestion, async ({ body }) => ({
    status: 201,
    message: 'Question added',
    data: await getService().createQuestion(body),
  })),
  updateQuestion: endpoint(visibilitySchemas.updateQuestion, async ({ params, body }) => ({
    message: 'Question saved',
    data: await getService().updateQuestion(params.id, body),
  })),
  seedStarter: endpoint({}, async () => {
    const result = await getService().seedStarterQuestions();
    return {
      status: result.skipped ? 200 : 201,
      message: result.skipped ? 'Questions already exist; nothing was added' : 'Starter questions added',
      data: result,
    };
  }),
  history: endpoint(visibilitySchemas.history, async ({ params, query }) => {
    const { page, limit, ...rest } = query;
    const { question, items, total } = await getService().questionHistory(params.id, {
      page,
      limit,
      ...rest,
    });
    return {
      data: { question, results: items },
      meta: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
    };
  }),

  addManualResult: endpoint(visibilitySchemas.manualResult, async ({ body, req }) => ({
    status: 201,
    message: 'Result recorded',
    data: await getService().addManualResult(body, currentUserId(req)),
  })),

  listRuns: endpoint(visibilitySchemas.listRuns, async ({ query }) => ({
    data: await getService().listRuns(query.limit),
  })),
  currentRun: endpoint({}, async () => ({ data: await getService().currentRun() })),
  getRun: endpoint(visibilitySchemas.runId, async ({ params }) => ({
    data: await getService().getRun(params.id),
  })),
  startRun: endpoint(visibilitySchemas.startRun, async ({ body, req }) => {
    const { run } = await getService().startRun({
      trigger: 'manual',
      startedBy: currentUserId(req),
      ...(body.providers ? { providers: body.providers } : {}),
      ...(body.questionIds ? { questionIds: body.questionIds } : {}),
    });
    return { status: 202, message: 'Run started', data: presentRun(run, true) };
  }),
  pauseRun: endpoint(visibilitySchemas.runId, async ({ params }) => ({
    status: 202,
    message: 'Pause requested; the run stops after its current check',
    data: presentRun(await getService().pauseRun(params.id)),
  })),
  resumeRun: endpoint(visibilitySchemas.runId, async ({ params }) => {
    const { run } = await getService().resumeRun(params.id);
    return { status: 202, message: 'Run resumed', data: presentRun(run, true) };
  }),
  cancelRun: endpoint(visibilitySchemas.runId, async ({ params }) => ({
    status: 202,
    message: 'Run cancelled',
    data: presentRun(await getService().cancelRun(params.id)),
  })),

  latest: endpoint(visibilitySchemas.latest, async ({ query }) => ({
    data: await getService().latestReport(query.provider),
  })),
  trends: endpoint(visibilitySchemas.trends, async ({ query }) => ({
    data: await getService().trends(query.weeks, query.provider),
  })),
  competitors: endpoint(visibilitySchemas.competitors, async ({ query }) => ({
    data: await getService().competitors(query.limit, query.provider),
  })),
});
