// Reading the log lines of the macro (mock.logs: { level, args }) in the tests
export const logsOf = (mock, level) => mock.logs.filter((entry) => entry.level === level);

// The arguments of a log line as text; an Error becomes its message
export const logText = (entry) => entry.args.map((arg) => (typeof arg === 'string' ? arg : JSON.stringify(arg, (_k, v) => (v instanceof Error ? v.message : v)))).join(' ');

// The text of a log line: the Message of an object, else the string
export const messageOf = (entry) => entry.args.map((arg) => (typeof arg === 'string' ? arg : (arg?.Message ?? JSON.stringify(arg)))).join(' ');

// Every line as text, one per line
export const allLogs = (mock) => mock.logs.map(logText).join('\n');

// Every line as one JSON text (an Error as "name: message"), to search for a string in every logged value
export const logDump = (mock) => JSON.stringify(mock.logs, (_key, value) => (value instanceof Error ? `${value.name}: ${value.message}` : value));

// Lines of a level as messageOf (the Message of an object) ...
export const warnings = (mock) => logsOf(mock, 'warn').map(messageOf);
export const errors = (mock) => logsOf(mock, 'error').map(messageOf);
export const infoLines = (mock) => logsOf(mock, 'info').map(messageOf);

// ... or as logText (the whole object)
export const warningTexts = (mock) => logsOf(mock, 'warn').map(logText);
export const errorTexts = (mock) => logsOf(mock, 'error').map(logText);
export const infoTexts = (mock) => logsOf(mock, 'info').map(logText);
