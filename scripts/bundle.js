//The one way a macro is bundled, used by scripts/build.js and scripts/size.js: Rollup with xapi external and the banner of the macro.
//entry and banner are relative to the repository root (or absolute). Returns { code, modules } where modules is Rollup's rendered modules ({ [absolute id]: { renderedLength } })
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { rollup } from 'rollup';
import { root } from './paths.js';

export async function bundle({ entry, banner, treeshake }) {
  const build = await rollup({
    input: path.resolve(root, entry),
    external: ['xapi'],
    treeshake: treeshake === true,
    onLog(level, log) {
      if (level === 'warn') {
        throw new Error(`Rollup warning in ${entry}: ${log.message}`);
      }
    }
  });
  const { output } = await build.generate({
    format: 'es',
    banner: (await readFile(path.resolve(root, banner), 'utf8')).trimEnd()
  });
  await build.close();
  return { code: output[0].code, modules: output[0].modules };
}
