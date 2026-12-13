#!/usr/bin/env python3
"""Crea package.json + tsconfig.json de una action JavaScript del workspace: new-package.py <dominio>/<action> "<descripción>" dep1 dep2..."""
import json, os, sys

path, desc, *deps = sys.argv[1:]
name = path.rstrip('/').split('/')[-1]
depth = '../' * (path.count('/') + 1)
pkg = {
    'name': f'@platform-actions/{name}', 'version': '1.0.0', 'private': True, 'type': 'module', 'description': desc,
    'main': 'dist/index.mjs',
    'scripts': {'build': f'node {depth}scripts/build.mjs', 'typecheck': 'tsc --noEmit', 'test': 'vitest run'},
    'dependencies': dict(sorted({'@platform-actions/lib': 'workspace:*', **{d: 'catalog:' for d in deps}}.items())),
}
os.makedirs(f'{path}/src', exist_ok=True)
with open(f'{path}/package.json', 'w') as f:
    f.write(json.dumps(pkg, indent=2, ensure_ascii=False) + '\n')
with open(f'{path}/tsconfig.json', 'w') as f:
    f.write(json.dumps({'extends': f'{depth}tsconfig.base.json', 'include': ['src', 'test']}, indent=2) + '\n')
