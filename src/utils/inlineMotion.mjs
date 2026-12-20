import { minifySync } from 'vite';
import { safeInlineJson } from './safeInlineJson.mjs';

// Run the four small bootstraps in their original positions before first paint.
// Only static source is compiled. Page values remain separately HTML-escaped.
const compiled = new Map();

export function inlineMotion(source, constants = {}) {
  if (!compiled.has(source)) {
    const { code, errors } = minifySync('motion.js', source, {
      module: false, compress: { target: 'es2021' }
    });
    if (errors?.length || !code || /<\/script/i.test(code)) {
      throw new Error('Invalid motion bootstrap');
    }
    compiled.set(source, code);
  }
  const bindings = Object.entries(constants).map(([name, value]) => {
    if (!/^[a-zA-Z_$][\w$]*$/.test(name)) throw new Error('Invalid bootstrap binding');
    return 'const ' + name + '=' + safeInlineJson(value) + ';';
  }).join('');
  return '(()=>{' + bindings + compiled.get(source) + '})();';
}
