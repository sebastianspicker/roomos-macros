import js from '@eslint/js';
import globals from 'globals';

//Globals of the RoomOS macro runtime (QuickJS on RoomOS 11.28+), which is neither Node nor a browser
const macroGlobals = {
  console: 'readonly',
  setTimeout: 'readonly',
  clearTimeout: 'readonly',
  setInterval: 'readonly',
  clearInterval: 'readonly'
};

//Network, DNS and process modules (with and without the node: prefix)
const RESTRICTED_MODULES = ['http', 'http2', 'https', 'net', 'tls', 'dns', 'dns/promises', 'dgram', 'child_process'].flatMap(name => [`node:${name}`, name]);
const RESTRICTED_MESSAGE = 'Tests and scripts do not use the network, DNS or other processes (allowed only where eslint.config.js says so).';
const DELETE_FUNCTIONS = ['rm', 'rmSync', 'rmdir', 'rmdirSync', 'unlink', 'unlinkSync'];
//Deleting, copying over and renaming files by any object (a destructured or aliased fs would get around the object names above)
const FS_MUTATORS = '^(rm|rmSync|rmdir|rmdirSync|unlink|unlinkSync|cp|cpSync|copyFile|copyFileSync|rename|renameSync)$';
const FS_MODULES = '^(node:)?fs(\\/promises)?$';
const TEST_FS_MESSAGE = 'Tests delete, copy and rename only through test/support/tmp.js. A test that really renames a file in its own temp directory says so with eslint-disable-next-line and a reason.';
const testSyntaxRestrictions = [
  { selector: `MemberExpression[property.name=/${FS_MUTATORS}/]`, message: TEST_FS_MESSAGE },
  { selector: `MemberExpression[computed=true][property.value=/${FS_MUTATORS}/]`, message: TEST_FS_MESSAGE },
  { selector: `ObjectPattern > Property[key.name=/${FS_MUTATORS}/]`, message: TEST_FS_MESSAGE },
  { selector: `ImportExpression[source.value=/${FS_MODULES}/]`, message: 'Import fs statically at the top of the file, so that the delete restrictions apply.' },
  { selector: `CallExpression[callee.property.name='getBuiltinModule']`, message: 'Import fs statically at the top of the file, so that the delete restrictions apply.' },
  { selector: `MemberExpression[property.name='createRequire']`, message: 'createRequire would get around the import restrictions.' }
];
const DELETE_MESSAGE = 'Tests delete only through removeTempDir() of test/support/tmp.js.';
//Scripts never import test code. no-restricted-imports does not see a dynamic import(), so a syntax rule covers it
const TEST_IMPORT_PATTERN = { regex: '(^|/)test/', message: 'Scripts never import test code (the simulator they use lives in scripts/simulator/).' };
const SIMULATOR_FS_MESSAGE = 'The simulator only reads files (readFileSync of node:fs): it writes, copies, renames and deletes nothing; macro sources are served by its module load hook.';
const simulatorSyntaxRestrictions = testSyntaxRestrictions.map(rule => (rule.message === TEST_FS_MESSAGE ? { ...rule, message: SIMULATOR_FS_MESSAGE } : rule));
//Read-only file access of the simulator: readFileSync of node:fs and nothing else of fs
const simulatorFsImports = [
  ...['node:fs', 'fs'].map(name => ({ name, allowImportNames: ['readFileSync'], message: SIMULATOR_FS_MESSAGE })),
  ...['node:fs/promises', 'fs/promises'].map(name => ({ name, message: SIMULATOR_FS_MESSAGE }))
];
const DEPLOY_IMPORT_PATTERN = { regex: '(^|/)deploy(/|\\.js$)', message: 'The simulator does not depend on deploy (deploy uses the simulator).' };
//no-restricted-imports does not see a dynamic import(): the restricted modules again, as import('...')
const networkImportSyntax = { selector: `ImportExpression[source.value=/^(node:)?(http|http2|https|net|tls|dns|dns\\/promises|dgram|child_process)$/]`, message: RESTRICTED_MESSAGE };
//process.getBuiltinModule('node:https') would get around every import rule
const builtinModuleSyntax = { selector: `MemberExpression[property.name='getBuiltinModule'], MemberExpression[computed=true][property.value='getBuiltinModule'], ObjectPattern > Property[key.name='getBuiltinModule']`, message: RESTRICTED_MESSAGE };
const deployImportSyntax = { selector: `ImportExpression[source.value=/(^|\\/)deploy(\\/|\\.js$)/]`, message: DEPLOY_IMPORT_PATTERN.message };
const scriptSyntaxRestrictions = [
  { selector: `ImportExpression[source.value=/(^|\\/)test\\//]`, message: 'Scripts never import test code (the simulator they use lives in scripts/simulator/).' },
  { selector: `ImportExpression[source.type!='Literal']`, message: 'A dynamic import() in scripts/ names its module with a literal path, so that the boundary rules can check it.' },
  networkImportSyntax,
  builtinModuleSyntax
];
//Globals that reach the network without importing a module
const networkGlobals = ['fetch', 'WebSocket', 'EventSource', 'XMLHttpRequest'].map(name => ({ name, message: RESTRICTED_MESSAGE }));
const moduleRestrictions = RESTRICTED_MODULES.map(name => ({ name, message: RESTRICTED_MESSAGE }));
//The network globals by globalThis or global (no-restricted-globals sees only the bare name)
const networkProperties = ['globalThis', 'global'].flatMap(object => ['fetch', 'WebSocket', 'EventSource', 'XMLHttpRequest'].map(property => ({ object, property, message: RESTRICTED_MESSAGE })));
//Named imports like import { rm } from 'node:fs/promises' would get around no-restricted-properties
const createRequireImports = ['module', 'node:module'].map(name => ({ name, importNames: ['createRequire'], message: 'createRequire would get around the import restrictions.' }));
const deleteImports = ['fs', 'node:fs', 'fs/promises', 'node:fs/promises'].map(name => ({
  name, importNames: [...DELETE_FUNCTIONS, 'cp', 'cpSync', 'copyFile', 'copyFileSync', 'rename', 'renameSync'], message: `${DELETE_MESSAGE} ${TEST_FS_MESSAGE}`
}));

export default [
  {
    ignores: [
      'node_modules/**',
      //Dot directories hold local caches and copies, never sources
      '.*/**',
      //Backups of scripts/deploy.js (copies of macros from a device, gitignored)
      'deploy-backups/**',
      //The unmodified 2-2-12 macro used as the parity reference
      'test/usb-mode/fixtures/**',
      //The unmodified legacy suite Join Zoom 4-1-1 (own style: 4 spaces, Duktape fallbacks); not built into dist/
      'macros/join-zoom/legacy/**'
    ]
  },
  js.configs.recommended,
  {
    rules: {
      'no-unused-vars': 'warn',
      'eqeqeq': ['error', 'always'],
      'no-eval': 'error',
      'no-implied-eval': 'error',
      'no-new-func': 'error',
      'no-script-url': 'error',
      'no-new-wrappers': 'error',
      'no-throw-literal': 'error',
      'no-var': 'error',
      'prefer-const': 'error'
    }
  },
  {
    //dist/ is generated: Rollup writes let for values that it hoists, and the build takes out the comments of empty blocks
    files: ['dist/**/*.js'],
    rules: {
      'prefer-const': 'off',
      'no-empty': 'off'
    }
  },
  {
    files: ['macros/**/*.js', 'dist/**/*.js'],
    languageOptions: {
      ecmaVersion: 2020,
      sourceType: 'module',
      globals: macroGlobals
    }
  },
  {
    //Sources that Rollup bundles: they may import their own modules and macros/shared/
    files: ['macros/**/*.js'],
    rules: {
      'no-restricted-syntax': ['error', { selector: 'ImportExpression', message: 'A macro is bundled into one file: no dynamic import().' }],
      'no-restricted-imports': ['error', {
        patterns: [{
          regex: '^(?!xapi$|\\./[^/]+\\.js$|\\.\\./shared/[^/]+\\.js$)',
          message: "Macro sources may import only 'xapi', './<module>.js' and '../shared/<module>.js'."
        }]
      }]
    }
  },
  {
    //Files deployed to the device as they are: every macro is one file, only 'xapi' exists there for sure
    files: ['dist/**/*.js'],
    rules: {
      'no-restricted-syntax': ['error', { selector: 'ImportExpression', message: 'A deployed macro is one file: no dynamic import().' }],
      'no-restricted-imports': ['error', {
        patterns: [{
          regex: '^(?!xapi$)',
          message: "Deployed macros may import only 'xapi'."
        }]
      }]
    }
  },
  {
    files: ['test/**/*.js', 'scripts/**/*.js', 'eslint.config.js'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: globals.node
    }
  },
  {
    //Tests and tooling scripts have no business with the network, DNS or other processes, and tests do not delete anything
    //by themselves: the one helper (test/support/tmp.js) deletes only its own temp directories
    files: ['test/**/*.js', 'scripts/**/*.js'],
    rules: {
      'no-restricted-imports': ['error', { paths: moduleRestrictions }],
      'no-restricted-globals': ['error', ...networkGlobals]
    }
  },
  {
    files: ['scripts/**/*.js'],
    rules: {
      'no-restricted-imports': ['error', { paths: moduleRestrictions, patterns: [TEST_IMPORT_PATTERN] }],
      'no-restricted-syntax': ['error', ...scriptSyntaxRestrictions],
      'no-restricted-properties': ['error', ...networkProperties]
    }
  },
  {
    //The simulator only reads files and does not depend on deploy
    files: ['scripts/simulator/**/*.js'],
    rules: {
      'no-restricted-imports': ['error', {
        paths: [...moduleRestrictions, ...simulatorFsImports, ...createRequireImports],
        patterns: [TEST_IMPORT_PATTERN, DEPLOY_IMPORT_PATTERN]
      }],
      'no-restricted-syntax': ['error', ...scriptSyntaxRestrictions, deployImportSyntax, ...simulatorSyntaxRestrictions]
    }
  },
  {
    files: ['test/**/*.js'],
    rules: {
      'no-restricted-imports': ['error', { paths: [...moduleRestrictions, ...deleteImports, ...createRequireImports] }],
      'no-restricted-syntax': ['error', ...testSyntaxRestrictions, networkImportSyntax, builtinModuleSyntax],
      'no-restricted-properties': ['error', ...['fs', 'fsp', 'fsPromises'].flatMap(object => DELETE_FUNCTIONS.map(property => ({
        object, property, message: DELETE_MESSAGE
      }))), ...networkProperties]
    }
  },
  {
    //The HTTPS transport of the device client talks to the network (HTTPS, TLS); it still never imports test code
    files: ['scripts/deploy/transport.js'],
    rules: {
      'no-restricted-imports': ['error', {
        paths: moduleRestrictions.filter(rule => !['node:https', 'https', 'node:tls', 'tls', 'node:net', 'net'].includes(rule.name)),
        patterns: [TEST_IMPORT_PATTERN]
      }]
    }
  },
  {
    //The command line of the device client spawns node for the build check; it still never imports test code
    files: ['scripts/deploy.js'],
    rules: {
      'no-restricted-imports': ['error', {
        paths: moduleRestrictions.filter(rule => !['node:child_process', 'child_process'].includes(rule.name)),
        patterns: [TEST_IMPORT_PATTERN]
      }]
    }
  },
  {
    //The TLS test runs a server on 127.0.0.1 and the openssl CLI, the test of deploy-room55.sh runs bash with a stand-in for node
    //(the only tests with network or processes)
    files: ['test/scripts/deploy/tls.test.js', 'test/scripts/deploy-room55.test.js'],
    rules: {
      'no-restricted-imports': ['error', { paths: [...deleteImports, ...createRequireImports] }]
    }
  },
  {
    //The helper that deletes the temp directories of the tests
    files: ['test/support/tmp.js'],
    rules: {
      'no-restricted-imports': 'off',
      'no-restricted-properties': 'off',
      'no-restricted-syntax': 'off'
    }
  }
];
