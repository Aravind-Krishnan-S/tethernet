// Device health and scheduling policies for the Hub tab. Owner: the "health" worker (see docs/HUB-AI.md).
export const routes = {};
/** Called on every worker poll with what the worker reported as info.health (may be undefined). */
export function record(worker, health) { /* stub */ }
/** The hub asks before handing a job to a worker: { ok: true } or { ok: false, why }. */
export function allowJobs(worker) { return { ok: true }; }
/** Extra fields merged into each hub.workers() row (health, policy). */
export function decorate(workerId) { return {}; }
