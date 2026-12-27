// Generates src/viewer/payload.types.ts from the schema the Python side owns.
import { readFile, writeFile } from 'node:fs/promises';
import { compileFromFile } from 'json-schema-to-typescript';

const schema = new URL('../../src/agentcad/viewer/payload.schema.json', import.meta.url);
const target = new URL('../src/viewer/payload.types.ts', import.meta.url);

const types = await compileFromFile(schema.pathname, {
  bannerComment:
    '/* Generated from src/agentcad/viewer/payload.schema.json by `npm run types`. Do not edit. */',
  style: { singleQuote: true, printWidth: 100 },
});

if (process.argv.includes('--check')) {
  if ((await readFile(target, 'utf8')) !== types) {
    console.error('payload.types.ts does not match payload.schema.json. Run `npm run types`.');
    process.exit(1);
  }
} else {
  await writeFile(target, types);
}
