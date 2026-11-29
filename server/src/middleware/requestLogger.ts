import type { Logger } from 'pino';
import pinoHttp from 'pino-http';
import { logger } from '../utils/logger';

/**
 * Request log. The Authorization header carries each person's login token and must never
 * reach the logs (anyone reading `docker compose logs` could reuse it).
 */
export function createRequestLogger(baseLogger: Logger) {
  return pinoHttp({
    logger: baseLogger,
    redact: {
      paths: ['req.headers.authorization', 'req.headers.cookie', 'res.headers["set-cookie"]'],
      censor: '[oculto]',
    },
  });
}

export const requestLogger = createRequestLogger(logger);
