// Cloudflare Worker shell: all logic lives in routes.ts (pure, tested);
// this file only adapts the Workers fetch signature.

import { respond } from "./routes";

export interface Env {
  /** D1 warehouse binding (estate-metrics). Optional: the estate
   *  history endpoints return NotImplemented without it. */
  ESTATE_DB?: {
    prepare(query: string): { bind(...values: unknown[]): { all(): Promise<{ results: unknown[] }> } };
  };
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    return respond(req, env.ESTATE_DB);
  },
};
