import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { relative, resolve, sep } from 'node:path';

const [cmd, ...args] = process.argv.slice(2);

const xml = (s) =>
  String(s)
    .replace(/\x1b\[[0-9;]*m/g, '')
    .replace(/[^\x09\x0A\x0D\x20-\uD7FF\uE000-\uFFFD]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

if (cmd === 'is-jest') {
  const [script] = args;
  const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
  const body = pkg.scripts?.[script] ?? '';
  process.exit(/(^|[\s/])jest(\s|$)/.test(body) && !/&&|\|\||;/.test(body) ? 0 : 1);
}

if (cmd === 'convert') {
  const [input, output, testsDir] = args;
  if (!existsSync(input)) {
    console.log(`Sin resultados de Jest en ${input}`);
    process.exit(0);
  }
  const results = JSON.parse(readFileSync(input, 'utf8')).testResults ?? [];
  const root = process.cwd();
  const prefix = testsDir.replace(/\/+$/, '') + '/';
  const files = [];
  let skippedFiles = 0;
  let cases = 0;
  for (const r of results) {
    const path = relative(root, resolve(root, r.name ?? r.testFilePath ?? ''))
      .split(sep)
      .join('/');
    if (!path.startsWith(prefix)) {
      skippedFiles++;
      continue;
    }
    const lines = [`  <file path="${xml(path)}">`];
    for (const t of r.assertionResults ?? r.testResults ?? []) {
      const name = xml(t.fullName || t.title || 'test');
      const duration = Math.max(0, Math.round(Number(t.duration) || 0));
      const status = t.status;
      cases++;
      if (status === 'failed') {
        const msg = (t.failureMessages ?? []).join('\n');
        const first = msg.split('\n')[0] ?? '';
        lines.push(
          `    <testCase name="${name}" duration="${duration}"><failure message="${xml(first)}">${xml(msg)}</failure></testCase>`,
        );
      } else if (status === 'pending' || status === 'skipped' || status === 'todo' || status === 'disabled') {
        lines.push(
          `    <testCase name="${name}" duration="${duration}"><skipped message="${xml(status)}"/></testCase>`,
        );
      } else {
        lines.push(`    <testCase name="${name}" duration="${duration}"/>`);
      }
    }
    lines.push('  </file>');
    files.push(lines.join('\n'));
  }
  if (!files.length) {
    console.log(
      `::warning::Ningún archivo de prueba de Jest está bajo ${prefix} (sonar.tests): Sonar no recibe reporte de ejecución`,
    );
    process.exit(0);
  }
  writeFileSync(output, `<testExecutions version="1">\n${files.join('\n')}\n</testExecutions>\n`);
  console.log(`Reporte de ejecución para Sonar: ${cases} pruebas en ${files.length} archivos -> ${output}`);
  if (skippedFiles)
    console.log(
      `::notice::${skippedFiles} archivo(s) de prueba fuera de ${prefix} no se incluyen en el reporte de Sonar`,
    );
  process.exit(0);
}

console.error(`Uso: jest.mjs is-jest <script> | convert <jest.json> <salida.xml> <carpeta de pruebas>`);
process.exit(2);
