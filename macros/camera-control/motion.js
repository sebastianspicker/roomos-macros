//Manual movement: pan, tilt and zoom ramps with a safety stop, and the reset of the position
import { config } from './config.js';
import { hasOwn, sleep } from '../shared/xapi.js';
import { STOP_RETRY_MS } from './constants.js';
import * as commands from './commands.js';

const MOVES = {
  up: { axis: 'tilt', param: 'Tilt', value: 'Up', speed: 'TiltSpeed' },
  down: { axis: 'tilt', param: 'Tilt', value: 'Down', speed: 'TiltSpeed' },
  left: { axis: 'pan', param: 'Pan', value: 'Left', speed: 'PanSpeed' },
  right: { axis: 'pan', param: 'Pan', value: 'Right', speed: 'PanSpeed' },
  in: { axis: 'zoom', param: 'Zoom', value: 'In', speed: 'ZoomSpeed' },
  out: { axis: 'zoom', param: 'Zoom', value: 'Out', speed: 'ZoomSpeed' }
};
const PARAMS = { pan: 'Pan', tilt: 'Tilt', zoom: 'Zoom' };

//targets(kind): the ids of the cameras to move now, kind 'move' (pan, tilt, centre) or 'zoom'; getSpeed(): 1..15;
//tracking: see tracking.js; onManual(): called for every manual movement
export function createMotion({ targets, getSpeed, tracking, onManual, log }) {
  //axis -> { move, cameras, timer, released }: the movements that were started and not stopped yet
  const ramps = new Map();

  //The movement of an axis is stopped when no press of its button arrives for this long (a maximum hold time)
  function armSafety(axis, entry) {
    clearTimeout(entry.timer);
    entry.timer = setTimeout(() => {
      if (ramps.get(axis) !== entry) {
        return;
      }
      log.info(`No release of the ${axis} button within ${config.rampSafetyStopSeconds} seconds, the movement is stopped`);
      stopAxis(axis);
    }, config.rampSafetyStopSeconds * 1000);
  }

  //Stop for one axis of one camera; a failure is tried once more (unless that camera moves on this axis again by then)
  async function stopCamera(axis, id) {
    const params = { [PARAMS[axis]]: 'Stop' };
    if (await commands.ramp(id, params)) {
      return;
    }
    await sleep(STOP_RETRY_MS);
    const current = ramps.get(axis);
    if (current && current.cameras.includes(id)) {
      return;
    }
    if (!await commands.ramp(id, params)) {
      log.error({ 'Message': `Camera Ramp ${PARAMS[axis]} Stop failed twice on camera ${id}, the camera may keep moving`, 'Associated_Function': 'stopCamera()' });
    }
  }

  //Stops the movement of one axis on the cameras it was started on
  function stopAxis(axis) {
    const entry = ramps.get(axis);
    if (!entry) {
      return Promise.resolve();
    }
    ramps.delete(axis);
    clearTimeout(entry.timer);
    entry.released = true;
    if (ramps.size === 0) {
      tracking.touch();
    }
    return Promise.all(entry.cameras.map((id) => stopCamera(axis, id))).then(() => undefined);
  }

  async function start(move) {
    const spec = MOVES[move];
    if (!spec) {
      return;
    }
    const cameras = targets(spec.axis === 'zoom' ? 'zoom' : 'move');
    const previous = ramps.get(spec.axis);
    let dropped = [];
    if (previous) {
      //The same button again (or a repeated event while it is held) on the same cameras only extends the hold time
      if (previous.move === move && previous.cameras.length === cameras.length && cameras.every((id) => previous.cameras.includes(id))) {
        armSafety(spec.axis, previous);
        return;
      }
      //Cameras that the new movement does not cover are stopped now; the others get the new safety stop below
      clearTimeout(previous.timer);
      previous.released = true;
      dropped = previous.cameras.filter((id) => !cameras.includes(id)).map((id) => stopCamera(spec.axis, id));
    }
    const entry = { move, cameras, timer: undefined, released: false };
    ramps.set(spec.axis, entry);
    //The button may never report its release
    armSafety(spec.axis, entry);
    onManual();
    tracking.hold();
    await tracking.beforeMove();
    if (entry.released) {
      await Promise.all(dropped);
      return;
    }
    const params = { [spec.param]: spec.value, [spec.speed]: getSpeed() };
    const results = await Promise.all(cameras.map((id) => commands.ramp(id, params)));
    if (results.includes(false) && ramps.get(spec.axis) === entry) {
      log.error({ 'Message': `Camera Ramp ${spec.param} ${spec.value} failed on a camera, the ${spec.axis} movement is stopped on all cameras of the movement`, 'Associated_Function': 'start()' });
      await stopAxis(spec.axis);
    }
    await Promise.all(dropped);
  }

  //Another press or change event of a button that is held: the safety stop starts again
  function rearm(move) {
    const spec = MOVES[move];
    const entry = spec && ramps.get(spec.axis);
    if (entry && entry.move === move) {
      armSafety(spec.axis, entry);
    }
  }

  //A release only counts for the movement that is running: the release of an older direction on the same axis is ignored
  function stop(move) {
    if (!hasOwn(MOVES, move)) {
      return Promise.resolve();
    }
    const entry = ramps.get(MOVES[move].axis);
    return entry && entry.move === move ? stopAxis(MOVES[move].axis) : Promise.resolve();
  }

  //Moves every target back to its home position
  async function center() {
    const cameras = targets('move');
    onManual();
    await tracking.beforeMove();
    await Promise.all(cameras.map((id) => commands.resetPosition(id)));
  }

  //A restart of the macros while a button was held left the camera moving, because its release went to nobody. A stop that fails is
  //sent once more
  async function stopAll(cameras) {
    await Promise.all(cameras.flatMap(({ id, canMove, canZoom }) => [...(canMove ? ['pan', 'tilt'] : []), ...(canZoom ? ['zoom'] : [])]
      .filter((axis) => !ramps.has(axis))
      .map(async (axis) => {
        if (!await commands.ramp(id, { [PARAMS[axis]]: 'Stop' })) {
          await sleep(STOP_RETRY_MS);
          if (!ramps.has(axis)) {
            await commands.ramp(id, { [PARAMS[axis]]: 'Stop' });
          }
        }
      })));
  }

  return { start, rearm, stop, stopAll, center };
}
