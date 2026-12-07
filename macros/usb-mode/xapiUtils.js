//Small helpers around the xAPI: the generic ones come from macros/shared/xapi.js, plus the transition queue of USB mode
import { connect, TRANSITION_TIMEOUT_MS } from './constants.js';
import { createTransitionQueue } from '../shared/xapi.js';

export { sleep, escapeXml, isPlainObject, hasOwn, withTimeout, getKey, setKey, configNode, attempt, getConfig, applyConfig } from '../shared/xapi.js';

//Enable/disable sequences run one at a time so a standby or presentation stop never interleaves with a mode switch.
//A task that hangs (e.g. an xAPI call that never answers) is given up after TRANSITION_TIMEOUT_MS so the queue moves on
export const { queueTransition, currentTransition } = createTransitionQueue({ timeoutMs: TRANSITION_TIMEOUT_MS, logDetails: { 'Connect': connect } });
