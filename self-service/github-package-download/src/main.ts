import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import * as core from '@actions/core';
import { exec, getExecOutput } from '@actions/exec';

import { fail, run } from '@platform-actions/lib/action';
import { client, orNull } from '@platform-actions/lib/github';
import { choice, RX, str } from '@platform-actions/lib/inputs';
import { highest } from '@platform-actions/lib/semver';

type Kind = 'maven' | 'npm' | 'container';

async function download(url: string, token: string, file: string, optional = false): Promise<boolean> {
  const res = await fetch(url, { headers: { authorization: `Basic ${Buffer.from(`x:${token}`).toString('base64')}` } });
  if (!res.ok) {
    if (optional) return false;
    fail(`No se pudo descargar ${url.split('/').pop()} (HTTP ${res.status})`);
  }
  await writeFile(file, Buffer.from(await res.arrayBuffer()));
  return true;
}

async function main(): Promise<void> {
  const org = str('organization', { required: true, pattern: RX.org });
  const kind = choice('package-type', ['maven', 'npm', 'container'] as const) as Kind;
  const token = str('token', { required: true });
  const orgLc = org.toLowerCase();
  let pkg = core.getInput('package');
  let name: string;
  if (kind === 'maven') {
    if (!/^[A-Za-z0-9_.-]+:[A-Za-z0-9_.-]+$/.test(pkg)) fail('maven: package debe ser groupId:artifactId');
    name = pkg.replace(':', '.');
  } else if (kind === 'npm') {
    pkg = pkg.replace(new RegExp(`^@${orgLc}/`), '');
    if (!/^[a-z0-9][a-z0-9._-]{0,213}$/.test(pkg)) fail(`npm: package debe ser nombre o @${orgLc}/nombre`);
    name = pkg;
  } else {
    if (!/^[a-z0-9][a-z0-9._/-]{0,127}$/.test(pkg) || pkg.includes('..')) fail('container: nombre de imagen inválido');
    name = pkg;
  }

  const gh = client(token);
  const info =
    (await orNull(gh.rest.packages.getPackageForOrganization({ org, package_type: kind, package_name: name }))) ??
    fail(
      `No existe el package ${kind} '${name}' en ${org} o el token no tiene acceso (read:packages; con GITHUB_TOKEN, el package debe dar acceso a este repositorio)`,
    );
  const repo = info.repository?.name ?? '';
  const versions = await gh.paginate(gh.rest.packages.getAllPackageVersionsForPackageOwnedByOrg, {
    org,
    package_type: kind,
    package_name: name,
    per_page: 100,
  });
  const names =
    kind === 'container' ? versions.flatMap((v) => v.metadata?.container?.tags ?? []) : versions.map((v) => v.name);
  const v =
    highest(names) ??
    fail(`${name} no tiene versiones finales X.Y.Z (solo pre-releases o ninguna): ${names.slice(0, 5).join(' ')}`);
  core.info(`Última versión final de ${name}: ${v} (de ${names.length} versiones/tags)`);

  const dir = join(process.env.RUNNER_TEMP ?? '/tmp', 'package');
  await rm(dir, { recursive: true, force: true });
  await mkdir(dir, { recursive: true });
  let digest = '';
  if (kind === 'maven') {
    if (!repo) fail('El package maven no está vinculado a un repositorio (URL maven.pkg.github.com/<org>/<repo>)');
    const [g, a] = pkg.split(':') as [string, string];
    const base = `https://maven.pkg.github.com/${org}/${repo}/${g.replaceAll('.', '/')}/${a}/${v}`;
    await download(`${base}/${a}-${v}.pom`, token, join(dir, `${a}-${v}.pom`));
    const packaging =
      /<packaging>\s*([^<\s]+)\s*<\/packaging>/.exec(await readFile(join(dir, `${a}-${v}.pom`), 'utf8'))?.[1] ?? 'jar';
    const ext = packaging === 'pom' ? '' : ['war', 'aar'].includes(packaging) ? packaging : 'jar';
    if (ext) await download(`${base}/${a}-${v}.${ext}`, token, join(dir, `${a}-${v}.${ext}`));
    await download(`${base}/${a}-${v}-sources.jar`, token, join(dir, `${a}-${v}-sources.jar`), true);
  } else if (kind === 'npm') {
    const npmrc = join(process.env.RUNNER_TEMP ?? '/tmp', '.npmrc');
    await writeFile(
      npmrc,
      `@${orgLc}:registry=https://npm.pkg.github.com\n//npm.pkg.github.com/:_authToken=\${NODE_AUTH_TOKEN}\n`,
      { mode: 0o600 },
    );
    const rc = await exec(
      'npm',
      ['pack', `@${orgLc}/${name}@${v}`, '--userconfig', npmrc, '--ignore-scripts', '--silent'],
      {
        cwd: dir,
        env: { ...process.env, NODE_AUTH_TOKEN: token } as Record<string, string>,
        ignoreReturnCode: true,
        silent: true,
      },
    );
    await rm(npmrc, { force: true });
    if (rc !== 0) fail(`npm pack @${orgLc}/${name}@${v} falló`);
  } else {
    const image = `ghcr.io/${orgLc}/${name}:${v}`;
    const cfg = join(process.env.RUNNER_TEMP ?? '/tmp', 'docker');
    await exec('docker', ['--config', cfg, 'login', 'ghcr.io', '-u', 'x', '--password-stdin'], {
      input: Buffer.from(token),
      silent: true,
    });
    try {
      await exec('docker', ['--config', cfg, 'pull', '--quiet', image], { silent: true });
      digest = (
        await getExecOutput('docker', ['image', 'inspect', '--format', '{{index .RepoDigests 0}}', image], {
          silent: true,
        })
      ).stdout.trim();
      await writeFile(join(dir, 'DIGEST'), `${digest}\n`);
      await exec('bash', [
        '-c',
        'docker save "$1" | gzip -1 > "$2"',
        '_',
        image,
        join(dir, `${name.replaceAll('/', '_')}-${v}.tar.gz`),
      ]);
    } finally {
      await exec('docker', ['--config', cfg, 'logout', 'ghcr.io'], { silent: true, ignoreReturnCode: true });
    }
  }

  const sums: string[] = [];
  for (const f of (await readdir(dir)).sort())
    sums.push(
      `${createHash('sha256')
        .update(await readFile(join(dir, f)))
        .digest('hex')}  ${f}`,
    );
  await writeFile(join(dir, 'SHA256SUMS'), `${sums.join('\n')}\n`);
  core.setOutput('version', v);
  core.setOutput('repository', repo);
  core.setOutput('download-dir', dir);
  await core.summary
    .addHeading(`Package <code>${name}</code> (${kind}) · versión <code>${v}</code>`, 3)
    .addRaw(repo ? `Repositorio: <code>${repo}</code>` : '', true)
    .addCodeBlock(sums.join('\n'))
    .addRaw(digest ? `Digest: <code>${digest}</code>` : '', true)
    .write();
}

run(main);
