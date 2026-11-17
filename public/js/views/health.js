// Device health cards and scheduling policies (Hub tab). Owner: the "health" worker.
import { h } from '../lib.js';

/** { el, update(st), destroy() } - st is the /api/hub/status payload. */
export function createHealth({ getState, refreshAll }) {
  const el = h('div');
  return { el, update() {}, destroy() {} };
}
