//The macro API of a device over a transport: the putxml requests and the checks of their answers.
//send(xml, timeoutMs) -> Promise<string> is the answer of the device
//
//ASSUMPTIONS (shapes of the putxml answers; confirm them on a device, see docs/deploy.md):
// - POST /putxml with <Command><Macros><Macro><Get>...</Get></Macro></Macros></Command> answers
//   <MacroGetResult status="OK"><Macro item="1"><Name>..</Name><Active>True|False</Active><Content>..</Content></Macro>...
//   and Get without a Name returns every macro; Content True adds the content, exactly as stored
// - Errors are an element with status="Error" and a <Reason> child
// - Macros Macro Save takes Name, Overwrite True, Transpile False and the content as <body>; a Save does not change Active
// - Macros Macro Activate takes Name; Macros Runtime Restart takes no parameters
// - The macro storage of the device is 2048 KB (--limit-kb), the sum of the macro sizes
import { parseXml, escapeXml, textOf, childOf, descendants } from './xml.js';
import { oneLine, byteLength } from './text.js';

export const MAX_ANSWER_BYTES = 16 * 1024 * 1024;

//The device answered and said no (as opposed to a failure of the connection)
export class DeviceError extends Error {}

function command(pathNames, params = {}) {
  const open = pathNames.map(name => `<${name}>`).join('');
  const close = pathNames.map(name => `</${name}>`).reverse().join('');
  const inner = Object.entries(params).map(([key, value]) => `<${key}>${escapeXml(value)}</${key}>`).join('');
  return `<Command>${open}${inner}${close}</Command>`;
}

//Every element with a status attribute must be OK; the Reason of a failure is shown (one short line)
function checkAnswer(xml, what) {
  const tree = parseXml(xml);
  const withStatus = descendants(tree).filter(node => 'status' in node.attrs);
  const failed = withStatus.find(node => node.attrs.status.toLowerCase() !== 'ok');
  if (failed) {
    const reason = oneLine(textOf(descendants(failed, 'Reason')[0]));
    throw new DeviceError(`${what} failed (status ${oneLine(failed.attrs.status)}${reason ? `: ${reason}` : ''})`);
  }
  if (!withStatus.length) {
    throw new DeviceError(`${what}: unexpected answer from the device (no status)`);
  }
  return tree;
}

//undefined when the answer has no <Content>: that is not an empty macro
const contentOf = node => {
  const content = childOf(node, 'Content');
  return content && textOf(content);
};

//The macros of the device: Map name -> { active, content, bytes }
export async function readMacros(send, timeoutMs) {
  const tree = checkAnswer(await send(command(['Macros', 'Macro', 'Get'], { Content: 'True' }), timeoutMs * 2), 'Reading the macros');
  const macros = new Map();
  for (const node of descendants(tree, 'Macro')) {
    const name = textOf(childOf(node, 'Name')).trim();
    if (name) {
      const content = contentOf(node);
      macros.set(name, { active: textOf(childOf(node, 'Active')).trim().toLowerCase() === 'true', content, bytes: byteLength(content ?? '') });
    }
  }
  return macros;
}

//undefined when the device does not list the macro
export async function readMacro(send, name, timeoutMs) {
  const tree = checkAnswer(await send(command(['Macros', 'Macro', 'Get'], { Name: name, Content: 'True' }), timeoutMs * 2), `Reading ${name}`);
  const node = descendants(tree, 'Macro').find(macro => textOf(childOf(macro, 'Name')).trim() === name);
  return node && { active: textOf(childOf(node, 'Active')).trim().toLowerCase() === 'true', content: contentOf(node) };
}

//Throws a DeviceError when the device refuses
export async function saveMacro(send, { name, overwrite, content }, timeoutMs) {
  const answer = await send(command(['Macros', 'Macro', 'Save'], {
    Name: name, Overwrite: overwrite ? 'True' : 'False', Transpile: 'False', body: content
  }), timeoutMs * 2);
  checkAnswer(answer, `Saving ${name}`);
}

export async function activateMacro(send, name, timeoutMs) {
  checkAnswer(await send(command(['Macros', 'Macro', 'Activate'], { Name: name }), timeoutMs), `Activating ${name}`);
}

export async function restartRuntime(send, timeoutMs) {
  checkAnswer(await send(command(['Macros', 'Runtime', 'Restart']), timeoutMs), 'Restarting the macro runtime');
}
