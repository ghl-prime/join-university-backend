import { z } from 'zod';

import { idParams, objectId, pagination, queryBool } from '@/core/validation/common.js';

import { normaliseUrl } from './parsing/domain.js';
import { isValidTimezone } from './schedule.js';
import {
  ALL_PROVIDERS,
  AUTO_PROVIDERS,
  MANUAL_PROVIDERS,
  MAX_CITATIONS,
  MAX_COMPETITORS,
  MAX_QUESTIONS,
} from './visibility.constants.js';

const MIN_DATE = Date.UTC(2020, 0, 1);
const DAY_MS = 86_400_000;

/** ISO date or datetime, between 2020-01-01 and one day from now. */
export const isoDate = z
  .union([z.iso.datetime({ offset: true }), z.iso.date()])
  .transform((value) => new Date(value))
  .refine(
    (date) => date.getTime() >= MIN_DATE && date.getTime() <= Date.now() + DAY_MS,
    'Date is out of range',
  );

const questionFields = z.object({
  question: z.string().trim().min(10, 'Write the question the way a customer would ask it').max(300),
  keyword: z.string().trim().min(2).max(120),
  topic: z.string().trim().min(1).max(80),
  isActive: z.boolean(),
  order: z.number().int().min(0).max(10_000),
});

const url = z
  .string()
  .trim()
  .min(1)
  .max(2000)
  .refine((value) => normaliseUrl(value) !== null, 'Must be a URL or domain');

export const visibilitySchemas = {
  listQuestions: {
    query: pagination(50, MAX_QUESTIONS).extend({
      isActive: queryBool.optional(),
      topic: z.string().trim().max(80).optional(),
      search: z.string().trim().max(200).optional(),
    }),
  },
  createQuestion: {
    body: questionFields
      .partial({ topic: true, isActive: true, order: true })
      .strict()
      .transform((value) => ({ topic: 'general', isActive: true, order: 0, ...value })),
  },
  updateQuestion: {
    params: idParams,
    body: questionFields
      .partial()
      .strict()
      .refine((value) => Object.keys(value).length > 0, 'Nothing to update'),
  },
  history: {
    params: idParams,
    query: pagination(50, 200).extend({
      provider: z.enum(ALL_PROVIDERS).optional(),
      from: isoDate.optional(),
      to: isoDate.optional(),
    }),
  },
  manualResult: {
    body: z
      .object({
        questionId: objectId,
        provider: z.enum(MANUAL_PROVIDERS),
        /** When the answer was observed; defaults to now. */
        checkedAt: isoDate.optional(),
        mentioned: z.boolean().optional(),
        /** Rank in the answer's list, 1-based; omit if unclear (stored as null, never guessed). */
        position: z.number().int().min(1).max(100).nullable().optional(),
        /** The answer as observed. Used to derive mention/competitors when not given. */
        answerText: z.string().max(5000).optional(),
        snippet: z.string().trim().max(1000).optional(),
        citations: z.array(url).max(MAX_CITATIONS).default([]),
        competitors: z.array(z.string().trim().min(1).max(120)).max(MAX_COMPETITORS).default([]),
      })
      .strict(),
  },
  startRun: {
    body: z
      .object({
        providers: z.array(z.enum(AUTO_PROVIDERS)).min(1).max(AUTO_PROVIDERS.length).optional(),
        questionIds: z.array(objectId).min(1).max(MAX_QUESTIONS).optional(),
      })
      .strict(),
  },
  runId: { params: idParams },
  listRuns: { query: z.object({ limit: z.coerce.number().int().min(1).max(50).default(10) }) },
  trends: {
    query: z.object({
      weeks: z.coerce.number().int().min(1).max(52).default(12),
      provider: z.enum(ALL_PROVIDERS).optional(),
    }),
  },
  competitors: {
    query: z.object({
      limit: z.coerce.number().int().min(1).max(100).default(20),
      provider: z.enum(ALL_PROVIDERS).optional(),
    }),
  },
  latest: { query: z.object({ provider: z.enum(ALL_PROVIDERS).optional() }) },
  updateSchedule: {
    body: z
      .object({
        enabled: z.boolean(),
        dayOfWeek: z.number().int().min(0).max(6),
        hour: z.number().int().min(0).max(23),
        timezone: z.string().trim().max(60).refine(isValidTimezone, 'Unknown IANA timezone'),
      })
      .partial()
      .strict()
      .refine((value) => Object.keys(value).length > 0, 'Nothing to update'),
  },
};

export type CreateQuestionInput = z.output<typeof visibilitySchemas.createQuestion.body>;
export type UpdateQuestionInput = z.output<typeof visibilitySchemas.updateQuestion.body>;
export type ManualResultInput = z.output<typeof visibilitySchemas.manualResult.body>;
