import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import openapiTS, { astToString, COMMENT_HEADER } from 'openapi-typescript';

const scriptDir = import.meta.dirname;
const webDir = path.resolve(scriptDir, '..');
const schemaPath = path.resolve(webDir, '../../tobari-docs/schemas/openapi.yaml');
const outputPath = path.resolve(webDir, 'src/api/generated.ts');

const isCheckMode = process.argv.includes('--check');

function normalizeContent(text) {
  const lf = text.replace(/\r\n/g, '\n').trimEnd();
  return `${lf}\n`;
}

async function main() {
  const ast = await openapiTS(pathToFileURL(schemaPath));
  const body = astToString(ast);
  const banner = `${COMMENT_HEADER.trimEnd()}\n// Source: tobari-docs/schemas/openapi.yaml\n\n`;
  const generated = normalizeContent(`${banner}${body}`);

  if (isCheckMode) {
    let existing = null;
    try {
      existing = await fs.readFile(outputPath, 'utf8');
    } catch {
      console.error(
        `Missing generated OpenAPI types at ${path.relative(webDir, outputPath)}. Run "pnpm generate:api-types".`,
      );
      process.exit(1);
    }

    if (normalizeContent(existing) !== generated) {
      console.error(
        `Generated OpenAPI types at ${path.relative(webDir, outputPath)} are out of date. Run "pnpm generate:api-types".`,
      );
      process.exit(1);
    }

    console.log('OpenAPI TypeScript types are up to date.');
    return;
  }

  await fs.mkdir(path.dirname(outputPath), { recursive: true });
  await fs.writeFile(outputPath, generated, 'utf8');
  console.log(`Generated OpenAPI types at ${path.relative(webDir, outputPath)}.`);
}

main().catch((err) => {
  console.error('Failed to generate OpenAPI types:', err);
  process.exit(1);
});
