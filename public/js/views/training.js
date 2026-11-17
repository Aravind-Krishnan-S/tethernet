// Distributed training section (Hub tab). Owner: the "training" worker.
import { h } from '../lib.js';

/** { el, update(st), destroy() } - st is the /api/hub/status payload. */
export function createTraining({ getState, refreshAll }) {
  const el = h('div');
  return { el, update() {}, destroy() {} };
}
