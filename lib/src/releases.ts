import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';

import { exists, orNull, type GitHub } from './github.js';
import { RX } from './inputs.js';
import { highest } from './semver.js';

export interface Release {
  id: number;
  tag_name: string;
  draft: boolean;
  prerelease: boolean;
  html_url: string;
  author: { login: string } | null;
  assets: { id: number; name: string }[];
}

const pick = (r: Release): Release => ({
  id: r.id,
  tag_name: r.tag_name,
  draft: r.draft,
  prerelease: r.prerelease,
  html_url: r.html_url,
  author: r.author ? { login: r.author.login } : null,
  assets: r.assets.map((a) => ({ id: a.id, name: a.name })),
});

export async function findRelease(gh: GitHub, owner: string, repo: string, tag: string): Promise<Release | null> {
  const byTag = await orNull(gh.rest.repos.getReleaseByTag({ owner, repo, tag }));
  if (byTag) return pick(byTag as Release);
  const { data } = await gh.rest.repos.listReleases({ owner, repo, per_page: 100 });
  const draft = data.find((r) => r.tag_name === tag);
  return draft ? pick(draft as Release) : null;
}

export async function isPublished(gh: GitHub, owner: string, repo: string, tag: string): Promise<boolean> {
  const r = await findRelease(gh, owner, repo, tag);
  return !!r && !r.draft && !r.prerelease;
}

export async function latestPublished(gh: GitHub, owner: string, repo: string): Promise<string | null> {
  const { data } = await gh.rest.repos.listReleases({ owner, repo, per_page: 100 });
  return highest(data.filter((r) => !r.draft && !r.prerelease && RX.finalTag.test(r.tag_name)).map((r) => r.tag_name));
}

export interface CreateRelease {
  tag: string;
  notes: string;
  prerelease: boolean;
  files?: string[];
}

export async function createRelease(gh: GitHub, owner: string, repo: string, o: CreateRelease): Promise<string> {
  if (!(await exists(gh.rest.git.getRef({ owner, repo, ref: `tags/${o.tag}` }))))
    throw new Error(`No existe el tag ${o.tag}`);
  const files = o.files ?? [];
  const latest = o.prerelease ? 'false' : 'true';
  const { data } = await gh.rest.repos.createRelease({
    owner,
    repo,
    tag_name: o.tag,
    name: o.tag,
    body: o.notes,
    prerelease: o.prerelease,
    draft: files.length > 0,
    make_latest: latest,
  });
  for (const f of files) {
    await gh.rest.repos.uploadReleaseAsset({
      owner,
      repo,
      release_id: data.id,
      name: basename(f),
      data: (await readFile(f)) as unknown as string,
      headers: { 'content-type': 'application/octet-stream' },
    });
  }
  if (files.length)
    await gh.rest.repos.updateRelease({ owner, repo, release_id: data.id, draft: false, make_latest: latest });
  return data.html_url;
}

export async function publishRelease(gh: GitHub, owner: string, repo: string, id: number): Promise<void> {
  await gh.rest.repos.updateRelease({
    owner,
    repo,
    release_id: id,
    draft: false,
    prerelease: false,
    make_latest: 'true',
  });
}

export async function downloadAssets(
  gh: GitHub,
  owner: string,
  repo: string,
  release: Release,
  dir: string,
): Promise<string[]> {
  const { mkdir, writeFile } = await import('node:fs/promises');
  await mkdir(dir, { recursive: true });
  const out: string[] = [];
  for (const a of release.assets) {
    if (!a.name || a.name.includes('/') || a.name.startsWith('.'))
      throw new Error(`nombre de asset no válido: ${a.name}`);
    const res = await gh.rest.repos.getReleaseAsset({
      owner,
      repo,
      asset_id: a.id,
      headers: { accept: 'application/octet-stream' },
    });
    await writeFile(`${dir}/${a.name}`, Buffer.from(res.data as unknown as ArrayBuffer));
    out.push(`${dir}/${a.name}`);
  }
  return out;
}

export async function releaseAsset(
  gh: GitHub,
  owner: string,
  repo: string,
  release: Release,
  name: string,
): Promise<string | null> {
  const asset = release.assets.find((a) => a.name === name);
  if (!asset) return null;
  const res = await gh.rest.repos.getReleaseAsset({
    owner,
    repo,
    asset_id: asset.id,
    headers: { accept: 'application/octet-stream' },
  });
  return Buffer.from(res.data as unknown as ArrayBuffer).toString('utf8');
}
