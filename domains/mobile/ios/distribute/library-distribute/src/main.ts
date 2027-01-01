import * as core from '@actions/core';

import { run, workflowRepo } from '@platform-actions/lib/action';
import { signedCommit, tagCommit } from '@platform-actions/lib/commits';
import { client, fileAt, splitRepo, type GitHub } from '@platform-actions/lib/github';
import { RX, str } from '@platform-actions/lib/inputs';
import { log } from '@platform-actions/lib/log';

import { packageSwift, podspec, podspecPath, spmSupported, validate, type Binary } from './distribution.js';

async function head(gh: GitHub, owner: string, repo: string): Promise<{ branch: string; sha: string }> {
  const { data } = await gh.rest.repos.get({ owner, repo });
  const ref = await gh.rest.git.getRef({ owner, repo, ref: `heads/${data.default_branch}` });
  return { branch: data.default_branch, sha: ref.data.object.sha };
}

async function publishPodspec(gh: GitHub, owner: string, repo: string, b: Binary, content: string): Promise<boolean> {
  const path = podspecPath(b);
  const { branch, sha } = await head(gh, owner, repo);
  const current = await fileAt(gh, owner, repo, path, sha);
  if (current === content) {
    core.info(`${path} ya está publicado en ${owner}/${repo}`);
    return false;
  }
  if (current !== null)
    throw new Error(`${path} ya existe en ${owner}/${repo} con otro contenido: una versión no se reemplaza`);
  await signedCommit(gh, owner, repo, {
    branch,
    expectedHead: sha,
    headline: `feat(${b.name}): ${b.version}`,
    changes: { additions: { [path]: content } },
  });
  return true;
}

async function publishPackage(gh: GitHub, owner: string, repo: string, b: Binary, content: string): Promise<boolean> {
  const tagged = await tagCommit(gh, owner, repo, b.version);
  if (tagged) {
    if ((await fileAt(gh, owner, repo, 'Package.swift', tagged)) !== content)
      throw new Error(
        `El tag ${b.version} ya existe en ${owner}/${repo} con otro Package.swift: una versión no se reemplaza`,
      );
    core.info(`${b.version} ya está publicado en ${owner}/${repo}`);
    return false;
  }
  const { branch, sha } = await head(gh, owner, repo);
  const commit =
    (await fileAt(gh, owner, repo, 'Package.swift', sha)) === content
      ? sha
      : await signedCommit(gh, owner, repo, {
          branch,
          expectedHead: sha,
          headline: `feat(${b.name}): ${b.version}`,
          changes: { additions: { 'Package.swift': content } },
        });
  await gh.rest.git.createRef({ owner, repo, ref: `refs/tags/${b.version}`, sha: commit });
  return true;
}

async function main(): Promise<void> {
  const b = validate({
    name: str('name', { required: true }),
    version: str('version', { required: true }),
    url: str('url', { required: true }),
    checksum: str('checksum', { required: true }),
    deploymentTarget: str('deployment-target', { required: true }),
  });
  const { owner, repo: source } = splitRepo(workflowRepo());
  const specs = str('specs-repository', { required: true, pattern: RX.repoName });
  const spm = str('spm-repository', { pattern: RX.repoName });
  const gh = client(str('github-token', { required: true }));
  const { data: info } = await gh.rest.repos.get({ owner, repo: source });

  const pod = podspec(b, { summary: info.description ?? '', homepage: info.html_url, owner });
  const podPublished = await publishPodspec(gh, owner, specs, b, pod);
  core.setOutput('podspec-path', podspecPath(b));

  let spmState = 'omitido';
  if (!spm) spmState = 'omitido (sin spm-repository)';
  else if (!spmSupported(b.url))
    log.warn(
      `SPM omitido: Swift Package Manager solo acepta binaryTarget con https (${b.url}). Publica el registro con TLS para habilitarlo`,
    );
  else spmState = (await publishPackage(gh, owner, spm, b, packageSwift(b))) ? 'publicado' : 'ya existía';
  if (spmState === 'publicado' || spmState === 'ya existía') core.setOutput('spm-tag', b.version);
  else core.setOutput('spm-tag', '');

  await core.summary
    .addHeading(`${b.name} ${b.version}`, 3)
    .addTable([
      [
        { data: 'Distribución', header: true },
        { data: 'Dónde', header: true },
        { data: 'Estado', header: true },
      ],
      ['XCFramework', b.url, 'subido'],
      ['CocoaPods', `${owner}/${specs} · ${podspecPath(b)}`, podPublished ? 'publicado' : 'ya existía'],
      ['SPM', spm ? `${owner}/${spm} · tag ${b.version}` : '—', spmState],
    ])
    .write();
}

run(main);
