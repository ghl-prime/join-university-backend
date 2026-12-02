import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { z } from 'zod';

/**
 * Consistent JSON envelopes.
 *
 *   success: { success: true,  message, data, meta }
 *   error:   { success: false, message, error: { code, details? }, requestId }
 */
export interface PageMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface SuccessEnvelope<T> {
  success: true;
  message: string;
  data: T;
  meta: Record<string, unknown> | null;
}

export interface EndpointResult<T = unknown> {
  data: T;
  message?: string;
  meta?: Record<string, unknown> | PageMeta;
  status?: number;
}

export const sendSuccess = <T>(res: Response, result: EndpointResult<T>): void => {
  const body: SuccessEnvelope<T> = {
    success: true,
    message: result.message ?? 'OK',
    data: result.data,
    meta: (result.meta as Record<string, unknown> | undefined) ?? null,
  };
  res.status(result.status ?? 200).json(body);
};

interface Schemas {
  body?: z.ZodType;
  query?: z.ZodType;
  params?: z.ZodType;
}

type Parsed<S, K extends keyof Schemas> =
  S extends Record<K, infer T extends z.ZodType> ? z.output<T> : undefined;

export interface EndpointContext<S extends Schemas> {
  body: Parsed<S, 'body'>;
  query: Parsed<S, 'query'>;
  params: Parsed<S, 'params'>;
  req: Request;
  res: Response;
}

/**
 * Typed request handler with zod validation of body, query and params. The parsed (and coerced/defaulted) values are
 * handed to the handler; a ZodError becomes a 400 VALIDATION_ERROR in the global error handler. Express 5 forwards
 * rejected promises to the error middleware, so no `catchAsync` wrapper is needed.
 *
 * Return an EndpointResult to send the success envelope, or `undefined` after writing the response yourself
 * (file downloads).
 */
export const endpoint =
  <S extends Schemas>(
    schemas: S,
    handler: (ctx: EndpointContext<S>) => Promise<EndpointResult | undefined> | EndpointResult | undefined,
  ): RequestHandler =>
  async (req: Request, res: Response, _next: NextFunction) => {
    const [body, query, params] = await Promise.all([
      schemas.body ? schemas.body.parseAsync(req.body ?? {}) : undefined,
      schemas.query ? schemas.query.parseAsync(req.query) : undefined,
      schemas.params ? schemas.params.parseAsync(req.params) : undefined,
    ]);
    const result = await handler({
      body: body as Parsed<S, 'body'>,
      query: query as Parsed<S, 'query'>,
      params: params as Parsed<S, 'params'>,
      req,
      res,
    });
    if (result && !res.headersSent) sendSuccess(res, result);
  };
