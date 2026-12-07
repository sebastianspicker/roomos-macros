// Inline fixture macros: the source runs in the simulator as the macro 'Fixture' (served from memory, no file is written),
// after `import xapi from 'xapi'` and with globalThis.__fx = { xapi, seen: [] } for what the fixture records
import { bootMacro } from './macro-harness.js';

export const fixtureSource = (source) => `import xapi from 'xapi';\nglobalThis.__fx = { xapi, seen: [] };\n${source}\n`;
export const bootFixture = (source, options = {}) => bootMacro({ name: 'Fixture', source: fixtureSource(source), ...options });
export const seen = () => globalThis.__fx.seen;

// A panel with one widget, for the panel and widget checks
export const FIXTURE_PANEL = `<Extensions><Panel><PanelId>fx_panel</PanelId><Name>Fixture</Name><Page><Row><Widget><WidgetId>fx_w1</WidgetId></Widget></Row></Page></Panel></Extensions>`;
