import { z } from 'zod';

/** Contract for `GET /healthz`, shared by the server and its callers. */
export const healthResponse = z.object({
  status: z.enum(['ok', 'unavailable']),
  database: z.enum(['ok', 'unreachable']),
});

export type HealthResponse = z.infer<typeof healthResponse>;
