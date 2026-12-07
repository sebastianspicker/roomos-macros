// Contract checks that every macro of the collection must pass, on top of its own tests.
import assert from 'node:assert/strict';

export const formatArgs = (args) => args.map((arg) => (typeof arg === 'string' ? arg : JSON.stringify(arg, (_key, value) => (
  value instanceof Error ? `${value.name}: ${value.message}` : value
)))).join(' ');

const ROW_COLUMNS = 4;
const WIDGET_WRITES = ['userinterface extensions widget setvalue', 'userinterface extensions widget unsetvalue'];
const widgetIdsIn = (xml) => [...String(xml ?? '').matchAll(/<WidgetId>([\s\S]*?)<\/WidgetId>/g)].map((m) => m[1]);

// Returns a list of problems (empty when the macro keeps the contract).
// prefix: every PanelId and WidgetId the macro saves must start with it; allowLogs: strings (substring) or RegExps for
// warn/error log lines that are expected.
export function contractChecks(mock, { prefix, allowLogs = [] } = {}) {
  const problems = [];

  for (const log of mock.logs ?? []) {
    if (log.level !== 'warn' && log.level !== 'error') continue;
    const line = `${log.level}: ${formatArgs(log.args)}`;
    if (!allowLogs.some((a) => (a instanceof RegExp ? a.test(line) : line.includes(a)))) problems.push(`unexpected log: ${line}`);
  }

  for (const reason of mock.unhandled ?? []) problems.push(`unhandled rejection: ${reason instanceof Error ? reason.message : String(reason)}`);

  for (const error of mock.timerErrors ?? []) problems.push(`timer callback threw: ${error instanceof Error ? error.message : String(error)}`);
  for (const warning of mock.timerWarnings ?? []) problems.push(`timer warning: ${warning}`);

  // A widget write is valid when its widget was in a panel saved before it (or present from the previous boot); a widget
  // that disappears later (e.g. a row removed when a camera is unplugged) does not make its earlier writes wrong
  const known = new Set();
  for (const xml of (mock.initialPanelXml ?? new Map()).values()) for (const id of widgetIdsIn(xml)) known.add(id);
  for (const command of mock.commands) {
    if (command.key === 'userinterface extensions panel save') for (const id of widgetIdsIn(command.body)) known.add(id);
    if (WIDGET_WRITES.includes(command.key) && !known.has(command.args?.WidgetId)) {
      problems.push(`${command.path}: WidgetId ${command.args?.WidgetId} is not in any saved panel`);
    }
  }

  // A row of a panel page is 4 columns wide: the sizes of its widgets add up to at most 4 (a widget without a size counts 1)
  for (const [panelId, xml] of mock.panelXml ?? []) {
    for (const row of String(xml).matchAll(/<Row>([\s\S]*?)<\/Row>/g)) {
      const width = [...row[1].matchAll(/<Widget>([\s\S]*?)<\/Widget>/g)].reduce((sum, widget) => sum + Number(/size=(\d+)/.exec(widget[1])?.[1] ?? 1), 0);
      if (width > ROW_COLUMNS) problems.push(`panel ${panelId}: a row is ${width} columns wide, the limit is ${ROW_COLUMNS}`);
    }
  }

  if (prefix !== undefined) {
    for (const [panelId] of mock.panelXml ?? []) {
      if (!panelId.startsWith(prefix)) problems.push(`PanelId ${panelId} does not start with ${prefix}`);
      for (const widgetId of mock.widgetIdsOf(panelId)) {
        if (!widgetId.startsWith(prefix)) problems.push(`WidgetId ${widgetId} (panel ${panelId}) does not start with ${prefix}`);
      }
    }
  }
  return problems;
}

export function assertContract(mock, options) {
  assert.deepEqual(contractChecks(mock, options), [], 'contract violations');
}

// The second boot (mock) saved no panel whose XML equals the one the first boot (prevMock) had saved
export function assertNoPanelResave(prevMock, mock) {
  const resaved = mock.commandsOf('userinterface extensions panel save')
    .filter((c) => prevMock.panelXml.get(c.args?.PanelId) === String(c.body ?? ''))
    .map((c) => c.args.PanelId);
  assert.deepEqual(resaved, [], 'panels saved again with unchanged XML');
}

// APIs that do not exist in the QuickJS of RoomOS 11
const FORBIDDEN = [
  'Object.hasOwn', 'structuredClone', 'Intl.', '.toSorted(', '.toReversed(', '.toSpliced(', 'Object.groupBy', 'Map.groupBy',
  'Promise.withResolvers', 'queueMicrotask', 'performance.', '.findLast(', '.findLastIndex(', '.at(', '.replaceAll(',
  'Promise.any', 'WeakRef', 'FinalizationRegistry'
];

// Blanks comments and string/template literals (keeping the line breaks) so their text cannot match
const STRIP = /\/\/[^\n]*|\/\*[\s\S]*?\*\/|'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|`(?:\\.|[^`\\])*`/g;

// HEURISTIC: a text scan, not a parser. Comments and literals are stripped by a regular expression (a regex literal
// that contains a quote, or an API used inside a `${}` of a template literal, is not seen right), and an object that
// defines a method of the same name is a false positive. Use it as a tripwire, not as proof.
// Returns [{ api, line }].
export function forbiddenApis(code) {
  const clean = String(code).replace(STRIP, (m) => m.replace(/[^\n]/g, ' '));
  const found = [];
  for (const api of FORBIDDEN) {
    // Word boundaries: 'WeakRef' must not match inside 'MyWeakRef', 'Object.hasOwn' not inside 'Object.hasOwnProperty'
    const pattern = new RegExp(
      `${/^\w/.test(api) ? '(?<![\\w$.])' : ''}${api.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}${/\w$/.test(api) ? '(?![\\w$])' : ''}`,
      'g'
    );
    for (const match of clean.matchAll(pattern)) {
      found.push({ api, line: clean.slice(0, match.index).split('\n').length });
    }
  }
  return found;
}
