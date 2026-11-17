// Model library: inventory of models per device, downloads and deletes. Owner: the "models" worker (see docs/HUB-AI.md).
export const routes = {};
/** Called on every worker poll with what the worker reported as info.models (may be undefined). */
export function recordInventory(worker, models) { /* stub */ }
