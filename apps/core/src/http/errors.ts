import type { FastifyReply } from "fastify";

export class HttpError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export const notFound = (what = "Не найдено") => new HttpError(404, "NOT_FOUND", what);
export const badRequest = (message: string, code = "BAD_REQUEST") => new HttpError(400, code, message);
export const unprocessable = (message: string, code = "UNPROCESSABLE") => new HttpError(422, code, message);
export const conflict = (message: string, code = "CONFLICT") => new HttpError(409, code, message);

export function sendError(reply: FastifyReply, error: HttpError): FastifyReply {
  return reply.code(error.statusCode).send({ error: { code: error.code, message: error.message } });
}
