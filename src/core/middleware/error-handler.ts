import type { ErrorRequestHandler, RequestHandler } from 'express';
import mongoose from 'mongoose';
import multer from 'multer';
import { ZodError } from 'zod';

import { isProduction } from '@/config/env.js';
import { AppError, type ErrorCode } from '@/core/http/app-error.js';
import { logger } from '@/core/logger.js';

interface ErrorEnvelope {
  success: false;
  message: string;
  error: { code: ErrorCode; details?: unknown; stack?: string };
  requestId: string;
}

const hasNumber = <K extends string>(value: unknown, key: K): value is Record<K, number> =>
  typeof value === 'object' && value !== null && typeof (value as Record<string, unknown>)[key] === 'number';

/** Maps every error to `{ success: false, message, error: { code, details }, requestId }`. */
const normalise = (error: unknown): AppError => {
  if (error instanceof AppError) return error;

  if (error instanceof ZodError) {
    return new AppError(400, 'Validation failed', {
      code: 'VALIDATION_ERROR',
      details: error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
    });
  }
  if (error instanceof mongoose.Error.ValidationError) {
    return new AppError(400, 'Validation failed', {
      code: 'VALIDATION_ERROR',
      details: Object.values(error.errors).map((e) => ({ path: e.path, message: e.message })),
    });
  }
  if (error instanceof mongoose.Error.CastError) {
    return new AppError(400, `Invalid value for ${error.path}`, { details: { path: error.path } });
  }
  if (hasNumber(error, 'code') && error.code === 11000) {
    const keyValue = (error as unknown as { keyValue?: Record<string, unknown> }).keyValue ?? {};
    const field = Object.keys(keyValue)[0] ?? 'value';
    return AppError.conflict(`That ${field} is already in use`, { field, value: keyValue[field] });
  }
  if (error instanceof multer.MulterError) {
    if (error.code === 'LIMIT_FILE_SIZE') return new AppError(413, 'File is too large');
    return AppError.badRequest(error.message);
  }
  // body-parser errors (malformed JSON, payload too large) carry `status`/`type`.
  if (hasNumber(error, 'status')) {
    const status = error.status;
    if (status === 413) return new AppError(413, 'Request body is too large');
    // express.static with `fallthrough: false` (missing /uploads files) reports 404 this way.
    if (status === 404) return AppError.notFound('File');
    if (status >= 400 && status < 500) return AppError.badRequest('Malformed request body');
  }
  return new AppError(500, 'Something went wrong', { code: 'INTERNAL_ERROR' });
};

export const errorHandler: ErrorRequestHandler = (error: unknown, req, res, _next) => {
  const appError = normalise(error);
  if (appError.statusCode >= 500) {
    logger.error({ err: error, reqId: req.id, path: req.originalUrl }, 'Unhandled error');
  }
  const body: ErrorEnvelope = {
    success: false,
    message: appError.message,
    error: {
      code: appError.code,
      ...(appError.details !== undefined ? { details: appError.details } : {}),
      ...(!isProduction && appError.statusCode >= 500 && error instanceof Error
        ? { stack: error.stack }
        : {}),
    },
    requestId: typeof req.id === 'string' ? req.id : String(res.getHeader('X-Request-Id') ?? ''),
  };
  if (res.headersSent) return;
  res.status(appError.statusCode).json(body);
};

export const notFoundHandler: RequestHandler = (req, _res, next) => {
  next(new AppError(404, `Route ${req.method} ${req.path} not found`));
};
