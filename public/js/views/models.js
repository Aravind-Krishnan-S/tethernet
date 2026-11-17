// Model library tab (AI tab). Owner: the "models" worker.
import { h } from '../lib.js';

/** { el, activate(), destroy() } - activate() is called each time the tab is shown. */
export function createModels() {
  const el = h('div');
  return { el, activate() {}, destroy() {} };
}
