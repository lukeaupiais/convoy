import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const transpile = (source) =>
  ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const asModule = (js) => 'data:text/javascript;base64,' + Buffer.from(js).toString('base64');
const read = (path) => readFile(new URL(`../../apps/web/src/shared/api/${path}`, import.meta.url), 'utf8');

/** Loads the web runtime API with its live channel, swapping React and the tab id. */
export async function loadWebRuntime({ client = 'test-client', react } = {}) {
  const live = transpile(await read('live.ts')).replace(
    /import \{ newId \} from '[^']+';/,
    `const newId = () => ${JSON.stringify(client)};`,
  ) + `\n// ${Math.random()}`; // a fresh module instance per load
  const runtime = transpile(await read('runtime.ts'))
    .replace(/import \{([^}]*)\} from 'react';/, (whole, names) =>
      react ? `const {${names}} = ${react};` : whole.replace("'react'", `'${import.meta.resolve('react')}'`))
    .replace(/from '\.\/live'/g, `from '${asModule(live)}'`);
  return import(asModule(runtime));
}
