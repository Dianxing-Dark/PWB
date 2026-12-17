"""Package final evidence, linked controls and original selected build receipts.

Keep repo-relative paths for offline rescore. Never archive whole runtime/work
directories, browser profiles, or files through symlinks.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import tarfile


parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('output', type=Path)
args = parser.parse_args()
base = Path.cwd().resolve()
release = base / 'releases/opencode-campaigns-v1/index.json'
index = json.loads(release.read_text())
file_types = {'.json', '.jsonl', '.mjs', '.js', '.html', '.css', '.md', '.txt', '.png', '.jpg', '.jpeg', '.webp', '.svg'}
blocked_dirs = {'runtime', 'node_modules', 'browser-temp', 'work', 'players-excluded', 'config', 'state', 'cache', 'data', 'tmp'}
blocked_names = {'auth.json', 'credentials.json', 'secrets.json', 'opencode.config.json', 'opencode.json', '.env'}
text_types = file_types - {'.png', '.jpg', '.jpeg', '.webp'}
secret = re.compile(rb'(?i)(?<![a-z0-9])(?:sk-(?:proj-)?[a-z0-9_-]{24,}|gh[pousr]_[a-z0-9]{28,}|github_pat_[a-z0-9_]{40,}|-----BEGIN (?:[A-Z ]+ )?PRIVATE KEY-----)')
linked = re.compile(r"runs/campaign-[\w.-]+(?:/[\w./-]+)*")
selected = set()


def add(path):
    if path.is_file() and path.resolve() == path and path.is_relative_to(base / 'runs') and path.suffix in file_types:
        relative = path.relative_to(base)
        if (path.name.lower() not in blocked_names and
                not any(part.startswith('.') or part.lower() in blocked_dirs for part in relative.parts)):
            selected.add(path)


for row in index['games']:
    # Full final run receipts, the normal and takeover seats, and original build trace.
    run = base / row['evidenceRun']
    for path in run.rglob('*'):
        add(path)
    build = base / row['buildRecord']
    for name in ('build.json', 'opencode.jsonl', 'opencode.stderr.txt', 'prompt.txt'):
        add(build.parent / name)

for report in (base / 'pilot/experience/campaign-calibration').glob('G*-G*.md'):
    for link in linked.findall(report.read_text()):
        path = base / link.rstrip('./')
        add(path)
    # Include complete named, pair-specific evaluator entrypoints referenced in prose.
    for match in re.findall(r'runs/(campaign-e2e-[\w-]+(?:tools|protocol|support)[\w-]*)', report.read_text()):
        for path in (base / 'runs' / match).glob('*.mjs'):
            add(path)

entries = sorted(selected)
for path in entries:
    if path.suffix in text_types and secret.search(path.read_bytes()):
        raise SystemExit(f'Credential-like content refused: {path.relative_to(base)}')

output = args.output.resolve()
tmp = output.with_name(output.name + '.partial')
if output.exists() or tmp.exists():
    raise SystemExit('Output already exists.')


def scrub(info):
    info.uid = info.gid = 0
    info.uname = info.gname = ''
    info.mode = 0o644
    return info


try:
    with tarfile.open(tmp, 'x:gz', compresslevel=2) as archive:
        for path in entries:
            archive.add(path, arcname=path.relative_to(base), recursive=False, filter=scrub)
    sha = hashlib.sha256()
    with tmp.open('rb') as file:
        for chunk in iter(lambda: file.read(2**20), b''):
            sha.update(chunk)
    os.rename(tmp, output)
    print(f'{len(entries)} files; {output.stat().st_size} bytes; SHA-256 {sha.hexdigest()}', flush=True)
except BaseException:
    tmp.unlink(missing_ok=True)
    raise
