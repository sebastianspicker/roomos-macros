//Builds dist/, exactly the files to paste onto the device: bundles every macro of scripts/collection.js into one file
//(npm run build; --check only compares and fails on stale, missing or extra files)
import { readFile, readdir, writeFile, mkdir } from 'node:fs/promises';
import { MACROS } from './collection.js';
import { findBlock } from './configBlock.js';
import { bundle } from './bundle.js';
import { root } from './paths.js';
import { isMain } from './cli.js';

const distDir = `${root}dist/`;

//undefined when the macro has no config file; any other read error (EACCES, ...) must not skip the check
export async function readConfigSource(file) {
  try {
    return await readFile(file, 'utf8');
  } catch (error) {
    if (error && error.code === 'ENOENT') {
      return undefined;
    }
    throw error;
  }
}

//The only argument is --check; the value of another argument is not echoed
export function parseBuildArgs(argv) {
  if (argv.some(arg => arg !== '--check')) {
    throw new Error('unknown argument; usage: node scripts/build.js [--check]');
  }
  return argv.includes('--check');
}

async function bundleMacro(macro) {
  const { entry, banner, treeshake } = macro;
  const { code } = await bundle({ entry, banner, treeshake });
  const raw = await readConfigSource(`${root}${macro.config}`);
  if (raw !== undefined) {
    checkConfigBlock(raw, code, treeshake === true, macro);
  }
  return code;
}

//The admin edits the configuration block in the deployed file, so it must reach dist/ word for word. With tree-shaking,
//Rollup can inline unchanged config values and drop properties, and an edit on the device would then do nothing.
//The block is the text between the '[... Configuration Start]' and '[... Configuration End]' markers of config.js. It is found
//with the finder of deploy (scripts/configBlock.js): the build fails on a block that deploy could not merge.
//macro ({ config, entry }) only names the files in the messages
export function checkConfigBlock(configSource, code, treeshake, macro = { config: 'config.js', entry: 'main.js' }) {
  //A config.js saved with CRLF line endings must not fail the comparison
  const block = findBlock(configSource.replace(/\r\n/g, '\n'));
  if (block === undefined) {
    throw new Error(`${macro.config} has no configuration markers: a deploy would replace the settings of the device without a word`);
  }
  if (block === null) {
    throw new Error(`The configuration markers of ${macro.config} do not form one block (exactly one Start line and one End line, ` +
      'the End line after the Start line)');
  }
  //Rollup drops the export keyword of the module
  const expected = (block.body.endsWith('\n') ? block.body.slice(0, -1) : block.body).replace(/^export const /gm, 'const ');
  if (!code.replace(/\r\n/g, '\n').includes(expected)) {
    throw new Error(`The configuration block of ${macro.config} is not in the bundle word for word ` +
      '(tree-shaking changed it?). Keep the config object alive, e.g. with Object.assign(config, {}) below the block');
  }
  //Without that call Rollup can fold unchanged config reads into the places that use them
  if (treeshake && !code.includes('Object.assign(config, {})')) {
    throw new Error(`The bundle of ${macro.entry} has no Object.assign(config, {}): Rollup could fold unchanged config values into the code ` +
      'that reads them, so an edit on the device would do nothing. Add Object.assign(config, {}); below the configuration block');
  }
}

async function main(check) {
  const files = new Map();
  for (const macro of MACROS) {
    files.set(`${macro.name}.js`, await bundleMacro(macro));
  }

  if (check) {
    const problems = [];
    const present = await readdir(distDir).catch(() => []);
    for (const [file, code] of files) {
      const current = await readFile(`${distDir}${file}`, 'utf8').catch(() => undefined);
      if (current === undefined) {
        problems.push(`dist/${file} is missing`);
      } else if (current !== code) {
        problems.push(`dist/${file} is out of date`);
      }
    }
    const extra = [];
    for (const file of present) {
      //.DS_Store is written by macOS Finder and ignored by git
      if (!files.has(file) && file !== '.DS_Store') {
        problems.push(`dist/${file} is not built by scripts/build.js`);
        extra.push(file);
      }
    }
    if (problems.length) {
      //Nothing is deleted here: the command is only printed
      const quote = file => `'dist/${file.replace(/'/g, `'\\''`)}'`;
      const removal = extra.length ? `\nTo remove the extra files, run by hand: rm ${extra.map(quote).join(' ')}` : '';
      console.error(`${problems.join('\n')}\nRun npm run build${removal}`);
      process.exit(1);
    }
  } else {
    await mkdir(distDir, { recursive: true });
    for (const [file, code] of files) {
      await writeFile(`${distDir}${file}`, code);
    }
  }
}

if (isMain(import.meta.url)) {
  let check;
  try {
    check = parseBuildArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`error: ${error.message}`);
    process.exit(2);
  }
  await main(check);
}
