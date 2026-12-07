//Temperature, humidity and air quality of the room for the summary. A device without these sensors has none of the paths, and then
//nothing is shown and nothing above debug is logged
import xapi from 'xapi';
import { isPlainObject, withTimeout } from '../shared/xapi.js';
import { sameType } from '../shared/common.js';
import { READ_TIMEOUT_MS } from './constants.js';

const PERIPHERALS = 'Peripherals ConnectedDevice';
//The number in the path of a connected device is its ID
const DEVICE_ID = /^\d{1,6}$/;
const MAX_DEVICES = 5;
//All the probing of one summary may take this long
const MAX_PROBE_MS = 20000;

//ASSUMPTION, to verify on a device: Status RoomAnalytics AmbientTemperature is the temperature in degrees Celsius, as a number or a
//number as text
//ASSUMPTION, to verify on a device: Status RoomAnalytics RelativeHumidity is the relative humidity in percent, as a number or a
//number as text
//ASSUMPTION, to verify on a device: Status RoomAnalytics AirQuality Index is the air quality index, as a number or a number as text
//ASSUMPTION, to verify on a device: a Room Navigator reports the same three values under Status Peripherals ConnectedDevice[n]
//RoomAnalytics (n is the ID of the entry of Status Peripherals ConnectedDevice)
const FIGURES = [
  { key: 'temperature', field: 'Temperature', suffix: ' °C', path: 'RoomAnalytics AmbientTemperature', min: -50, max: 100, digits: 1 },
  { key: 'humidity', field: 'Humidity', suffix: ' %', path: 'RoomAnalytics RelativeHumidity', min: 0, max: 100, digits: 0 },
  { key: 'airQuality', field: 'Air quality', suffix: '', path: 'RoomAnalytics AirQuality Index', min: 0, max: 100000, digits: 0 }
];

//A number, or a decimal number as text; nothing else (not null, [], false, '0x10', '')
const DECIMAL = /^-?\d+(\.\d+)?$/;
const toNumber = (value) => (typeof value === 'number' ? value : typeof value === 'string' && DECIMAL.test(value) ? Number(value) : NaN);

export function createRoomFigures({ caps, log }) {
  //The end of the time for one summary, so a device that answers slowly cannot hold it back
  let deadline = 0;
  const timeLeft = () => deadline - Date.now();

  //The value of a status path as a number in the range of the figure, undefined when there is none. The paths of the device are
  //checked with the capability probe (the device does not change); the paths of a Navigator are read directly every time, so an
  //answer of "missing" never sticks (a Navigator can be connected later)
  async function readNumber(path, figure, { probe }) {
    try {
      if (timeLeft() <= 0) {
        return undefined;
      }
      if (probe && !await caps.hasStatus(path)) {
        return undefined;
      }
      if (timeLeft() <= 0) {
        return undefined;
      }
      const value = await withTimeout(xapi.status.get(path), Math.min(READ_TIMEOUT_MS, timeLeft()), `Reading ${path}`);
      const number = toNumber(value);
      return Number.isFinite(number) && number >= figure.min && number <= figure.max ? number : undefined;
    } catch (e) {
      log.debug({ 'Message': `Status ${path} cannot be read: ${e && e.message}`, 'Associated_Function': 'readNumber()' });
      return undefined;
    }
  }

  //The IDs of the connected Navigators (the first MAX_DEVICES), only when the list exists
  async function navigatorIds() {
    try {
      if (timeLeft() <= 0 || !await caps.hasStatus(PERIPHERALS)) {
        return [];
      }
      const list = await withTimeout(xapi.status.get(PERIPHERALS), Math.min(READ_TIMEOUT_MS, Math.max(1, timeLeft())), `Reading ${PERIPHERALS}`);
      return [].concat(list || []).filter((entry) => isPlainObject(entry) && entry.ghost !== true && sameType(entry.Type, 'Navigator')
        && entry.Status === 'Connected' && DEVICE_ID.test(String(entry.ID)))
        .map((entry) => String(entry.ID)).slice(0, MAX_DEVICES);
    } catch (e) {
      log.debug({ 'Message': `${PERIPHERALS} cannot be read: ${e && e.message}`, 'Associated_Function': 'navigatorIds()' });
      return [];
    }
  }

  //Resolves { 'Temperature': '22.5 °C', ... } with the figures that are available (the device first, else the first connected
  //Navigator that has it); {} when there are none. At most MAX_PROBE_MS for all of it
  async function read() {
    deadline = Date.now() + MAX_PROBE_MS;
    const found = {};
    for (const figure of FIGURES) {
      found[figure.key] = await readNumber(figure.path, figure, { probe: true });
    }
    if (FIGURES.some((figure) => found[figure.key] === undefined)) {
      for (const id of await navigatorIds()) {
        for (const figure of FIGURES) {
          if (found[figure.key] === undefined) {
            found[figure.key] = await readNumber(`${PERIPHERALS} ${id} ${figure.path}`, figure, { probe: false });
          }
        }
      }
    }
    const fields = {};
    for (const figure of FIGURES) {
      if (found[figure.key] !== undefined) {
        fields[figure.field] = `${found[figure.key].toFixed(figure.digits)}${figure.suffix}`;
      }
    }
    return fields;
  }

  return { read };
}
