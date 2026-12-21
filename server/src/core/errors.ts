import type { ErrorRequestHandler, RequestHandler } from 'express';

export type FieldError = { path: string; message: string };

const TITLES: Record<number, string> = {
  400: 'Bad Request',
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'Not Found',
  409: 'Conflict',
  422: 'Unprocessable Content',
  429: 'Too Many Requests',
  500: 'Internal Server Error',
};

export class HttpError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    public readonly detail?: string,
    public readonly errors?: FieldError[],
    public readonly extra?: Record<string, unknown>,
  ) {
    super(detail ?? code);
  }
}

export function problemBody(status: number, code: string, instance: string, detail?: string, errors?: FieldError[], extra?: object) {
  return {
    type: `/problems/${code}`,
    title: TITLES[status] ?? 'Error',
    status,
    detail: detail ?? code,
    instance,
    code,
    errors: errors ?? [],
    ...(extra ?? {}),
  };
}

export const notFoundHandler: RequestHandler = (req, _res, next) => {
  next(new HttpError(404, 'not_found', `Route ${req.method} ${req.path} not found`));
};

export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  let status = 500;
  let code = 'internal_error';
  let detail: string | undefined = 'Internal server error';
  let errors: FieldError[] | undefined;
  let extra: object | undefined;
  if (err instanceof HttpError) {
    ({ status, code, errors } = err);
    detail = err.detail ?? err.code;
    extra = err.extra;
  } else if (err?.type === 'entity.parse.failed' || err?.status === 400) {
    status = 400;
    code = 'bad_request';
    detail = 'Malformed request body';
  } else if (err?.type === 'entity.too.large') {
    status = 400;
    code = 'payload_too_large';
    detail = 'Request body too large';
  } else {
    (req as any).log?.error({ err }, 'unhandled error');
  }
  res
    .status(status)
    .type('application/problem+json')
    .json(problemBody(status, code, req.originalUrl.split('?')[0]!, detail, errors, extra));
};
