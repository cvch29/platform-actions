#!/usr/bin/env python3
"""Cambia el scope npm de los paquetes del workspace (@<actual>/lib, @<actual>/<action>): rename-scope.py <nuevo-scope> [--docs <carpeta>] [--dry-run]"""
import argparse, json, os, re, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SELF = os.path.abspath(__file__)
SKIP_DIRS = {'node_modules', 'dist', '.git', 'coverage', 'repos'}
EXTENSIONS = ('.ts', '.mts', '.mjs', '.js', '.json', '.py', '.yml', '.yaml', '.md', '.mdx')
SKIP_FILES = {'pnpm-lock.yaml'}

parser = argparse.ArgumentParser(description='Cambia el scope npm de los paquetes del workspace de platform-actions.')
parser.add_argument('scope', help='Scope nuevo sin @, por ejemplo devsecops-actions')
parser.add_argument('--docs', help='Carpeta de documentación a actualizar también, por ejemplo ../platform-docs/docs (omite docs/repos, que se genera)')
parser.add_argument('--dry-run', action='store_true', help='Solo muestra qué archivos cambiarían')
args = parser.parse_args()

new = args.scope.lstrip('@')
if not re.fullmatch(r'[a-z0-9][a-z0-9._-]*', new):
    sys.exit(f'Scope inválido: {args.scope} (minúsculas, números, punto, guion o guion bajo)')

with open(os.path.join(ROOT, 'lib', 'package.json'), encoding='utf-8') as f:
    lib_name = json.load(f)['name']
match = re.fullmatch(r'@([^/]+)/lib', lib_name)
if not match:
    sys.exit(f'lib/package.json tiene el nombre {lib_name}: se esperaba @<scope>/lib')
old = match.group(1)
if old == new:
    sys.exit(f'El scope ya es @{new}')

pattern = re.compile(rf'@{re.escape(old)}/')
replacement = f'@{new}/'


def files(base):
    for dirpath, dirnames, filenames in os.walk(base):
        dirnames[:] = [d for d in dirnames if d not in SKIP_DIRS]
        for name in filenames:
            path = os.path.join(dirpath, name)
            if name.endswith(EXTENSIONS) and name not in SKIP_FILES and os.path.abspath(path) != SELF:
                yield path


bases = [ROOT] + ([os.path.abspath(args.docs)] if args.docs else [])
for base in bases:
    if not os.path.isdir(base):
        sys.exit(f'No existe la carpeta {base}')

changed, total = [], 0
for base in bases:
    for path in files(base):
        try:
            with open(path, encoding='utf-8') as f:
                text = f.read()
        except UnicodeDecodeError:
            continue
        text_new, count = pattern.subn(replacement, text)
        if not count:
            continue
        changed.append((os.path.relpath(path, os.path.dirname(ROOT)), count))
        total += count
        if not args.dry_run:
            with open(path, 'w', encoding='utf-8') as f:
                f.write(text_new)

for path, count in sorted(changed):
    print(f'{count:5}  {path}')
print(f'\n@{old}/ → @{new}/: {total} reemplazos en {len(changed)} archivos' + (' (dry-run, sin cambios)' if args.dry_run else ''))

if not any(p.endswith(os.path.join('lib', 'package.json')) for p, _ in changed):
    sys.exit('lib/package.json no cambió: revisa el scope actual')

if not args.dry_run:
    leftovers = [p for base in bases for p in files(base) if pattern.search(open(p, encoding='utf-8', errors='ignore').read())]
    if leftovers:
        sys.exit('Quedaron referencias al scope anterior:\n' + '\n'.join(leftovers))
    print('\nSiguientes pasos:')
    print('  pnpm install          # regenera pnpm-lock.yaml y los enlaces de node_modules')
    print('  pnpm typecheck && pnpm test')
    print('  Los dist/index.mjs no contienen el scope: no hace falta recompilarlos.')
