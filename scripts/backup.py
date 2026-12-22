"""Reefnote local snapshots. The only connection to the source is read-only."""
import argparse
import contextlib
import datetime
import fcntl
import hashlib
import json
import os
from pathlib import Path
import plistlib
import shutil
import sqlite3
import sys
import subprocess
import tempfile
import time
import zipfile

PROJECT = Path(__file__).resolve().parent.parent
DATA = PROJECT / 'data'
HOME = Path.home() / 'Library/Application Support/Reefnote/Backups'
LABEL = 'com.reefnote.backup'
AGENT = Path.home() / 'Library/LaunchAgents' / (LABEL + '.plist')


def now():
    return datetime.datetime.now(datetime.timezone.utc).isoformat(timespec='seconds')


def digest(path):
    h = hashlib.sha256()
    with path.open('rb') as f:
        for block in iter(lambda: f.read(1024 * 1024), b''):
            h.update(block)
    return h.hexdigest()


def verify(path):
    with contextlib.closing(sqlite3.connect(path.as_uri() + '?immutable=1&mode=ro', uri=True)) as db:
        if db.execute('PRAGMA integrity_check').fetchall() != [('ok',)]:
            raise ValueError('SQLite integrity check failed')
        if db.execute('PRAGMA foreign_key_check').fetchone():
            raise ValueError('Broken database references')
        counts = {table: db.execute('SELECT count(*) FROM ' + table).fetchone()[0]
                  for table in ('novels', 'cards', 'messages', 'scene_prose')}
        if not counts['novels']:
            raise ValueError('Empty library. Previous backups are preserved.')
        return counts


STAMP = '%Y%m%dT%H%M%S.%fZ.zip'
UTC = datetime.timezone.utc
WATCH = LABEL + '.watch'
VAULT = 'Protected-Recovery'
GIB = 1024**3


def save(path, value):
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as f:
        f.write(json.dumps(value, indent=2).encode())
        f.flush()
        os.fsync(f.fileno())
    Path(f.name).replace(path)


def load(path, default):
    return json.loads(path.read_text()) if path.exists() else default


def archive_time(name):
    stamp = datetime.datetime.strptime(name, STAMP).replace(tzinfo=UTC)
    if stamp.strftime(STAMP) != name:
        raise ValueError('Invalid archive name')
    return stamp


def expired(names, current):
    # Union of UTC calendar buckets. Always retain the newest, even after a long absence.
    seen, remove = set(), []
    for i, name in enumerate(sorted(names, reverse=True)):
        stamp = archive_time(name)
        age = current - stamp
        if age.total_seconds() < 0:
            raise ValueError('Archive timestamp is in the future')
        months = (current.year - stamp.year)*12 + current.month - stamp.month
        buckets = set()
        if age < datetime.timedelta(days=30):
            buckets.add(('day', stamp.date()))
        if age < datetime.timedelta(weeks=12):
            buckets.add(('week', stamp.isocalendar()[:2]))
        if months < 12:
            buckets.add(('month', stamp.year, stamp.month))
        if i and age >= datetime.timedelta(days=1) and not buckets - seen:
            remove.append(name)
        seen.update(buckets)
    return remove


def guard(root):
    if root.resolve() != root or DATA.resolve() in (root, *root.parents):
        raise ValueError('Unsafe backup folder')
    if root != HOME and not (root.parent.parent == Path(tempfile.gettempdir()).resolve()
                             and root.parent.name.startswith('reefnote-fixture-')):
        raise ValueError('Unexpected backup destination')


def preserve(data, root):
    # One-time, byte-for-byte copies. No changes to any source file.
    vault = root / VAULT
    if vault.exists():
        return verify_vault(root)
    with tempfile.TemporaryDirectory(dir=root) as tmp:
        stage = Path(tmp) / VAULT
        stage.mkdir()
        files = {}
        for src in [data / 'backups', root / 'keys', *root.glob('20*.zip')]:
            if src.is_symlink() or not src.exists():
                raise ValueError('Missing or unsafe recovery source')
            for p in src.rglob('*') if src.is_dir() else [src]:
                if p.is_symlink():
                    raise ValueError('Unsafe recovery file')
                if p.is_dir():
                    continue
                rel = p.relative_to(src.parent)
                dst = stage / rel
                dst.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(p, dst)
                files[str(rel)] = digest(p)
                if digest(dst) != files[str(rel)]:
                    raise ValueError('Recovery copy mismatch')
                dst.chmod(0o400)
        save(stage / 'checksums.json', files)
        (stage / 'checksums.json').chmod(0o400)
        stage.rename(vault)
    return verify_vault(root)


def verify_vault(root):
    vault = root / VAULT
    files = json.loads((vault / 'checksums.json').read_text())
    if not files or any(digest(vault / name) != sha for name, sha in files.items()):
        raise ValueError('Protected recovery copy mismatch')
    return len(files)


def storage(root):
    used = sum(p.stat().st_size for p in root.rglob('*') if not p.is_symlink() and p.is_file())
    free = shutil.disk_usage(root).free
    warnings = []
    if used > 5*GIB:
        warnings.append('Backups exceed 5 GiB')
    if free < 15*GIB:
        warnings.append('Under 15 GiB free')
    return dict(bytes_used=used, bytes_free=free, warnings=warnings)


def maintain(root, info, mode, stage):
    state_file = root / 'retention.json'
    state = load(state_file, {'managed': {}})
    managed = state['managed']
    latest = info['archive']
    archive_time(latest)
    current = datetime.datetime.now(UTC)
    if info['changed']:
        managed[latest] = digest(root / latest)
    if root == HOME and not (root / VAULT / 'checksums.json').is_file():
        raise ValueError('Missing recovery vault')
    if mode == 'migration':
        sources = sorted((PROJECT / 'src/lib/server/db').glob('*'))
        version = hashlib.sha256(''.join(digest(p) for p in sources if p.is_file()).encode()).hexdigest()
    if mode == 'milestone' or (mode == 'migration' and state.get('schema') != version):
        # Permanent exemption even when an unchanged archive is reused.
        managed.pop(latest, None)
        state.setdefault('protected', {})[latest] = digest(root / latest)
        save(state_file, state)
    for name, sha in state.get('protected', {}).items():
        archive_time(name)
        if name in managed or not (root / name).is_file():
            raise ValueError('Missing or conflicting protected backup')
    remove = expired(set(managed) | {latest}, current)
    last = state.get('audit', 0)
    due = current.timestamp() - last >= 7*86400
    if due or remove or mode in ('migration', 'milestone', 'drill'):
        restore(root / latest, stage / 'check', internal=True)
        state['drill'] = current.timestamp()
    if due or mode == 'drill':
        if (root / VAULT).exists() or root == HOME:
            state['vault_files'] = verify_vault(root)
        state['audit'] = current.timestamp()
        for name, sha in state.get('protected', {}).items():
            if digest(root / name) != sha:
                raise ValueError('Protected backup changed')
    # Validate the entire batch before retiring anything. Only registered files qualify.
    for name in remove:
        p = root / name
        if name == latest or p.is_symlink() or p.stat().st_nlink != 1 or digest(p) != managed[name]:
            raise ValueError('Unsafe or changed retention candidate')
    for name in remove:
        del managed[name]
    if mode == 'migration':
        state['schema'] = version
    save(state_file, state)  # A crash can only leave extra unregistered files.
    for name in remove:
        (root / name).unlink()
    info.update(retired=len(remove), rolling=len(managed), protected=len(state.get('protected', {})),
                last_restore=datetime.datetime.fromtimestamp(state['drill'], UTC).isoformat(),
                vault_files=state.get('vault_files'), **storage(root))


def health(root):
    result = load(root / 'status.json', {'ok': False, 'error': 'No backup status'})
    if result.get('ok'):
        elapsed = time.time() - datetime.datetime.fromisoformat(result['checked']).timestamp()
        if elapsed > 2100 or elapsed < -60:
            result.update(ok=False, error='Backup check overdue or clock incorrect')
        elif not (root / result['archive']).is_file():
            result.update(ok=False, error='Latest backup missing')
    result.update(storage(root))
    return result


def notify(message):
    if sys.platform == 'darwin':
        with contextlib.suppress(Exception):
            subprocess.run(['/usr/bin/osascript', '-e',
                            'display notification "' + message + '" with title "Reefnote"'],
                           timeout=10, check=False)


def monitor(root):
    result = health(root)
    alerts = result['warnings'] + ([] if result['ok'] else ['Backup failed or overdue'])
    path = root / 'alerts.json'
    previous = load(path, {})
    if alerts != previous.get('alerts') or time.time() - previous.get('time', 0) >= 86400:
        if alerts:
            notify('. '.join(alerts) + '. Check Reefnote backup status.')
        save(path, dict(alerts=alerts, time=time.time()))
    return result

def snapshot(data, root, mode='run'):
    guard(root)
    if data.resolve() in (root, *root.parents) or root in (data.resolve(), *data.resolve().parents):
        raise ValueError('Backup and source folders overlap')
    root.mkdir(parents=True, exist_ok=True, mode=0o700)
    root.chmod(0o700)
    with (root / '.lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        try:
            with tempfile.TemporaryDirectory(dir=root) as temp:
                if mode == 'protect':
                    return {'vault_files': preserve(data, root)}
                info = write_snapshot(data, root, Path(temp))
                maintain(root, info, mode, Path(temp))
        except Exception as exc:
            save(root / 'status.json', {'checked': now(), 'ok': False, 'error': str(exc)})
            raise
        save(root / 'status.json', info)
        return info


def write_snapshot(data, root, stage):
    key = data / 'secret.key'
    source = data / 'novel.db'
    if key.is_symlink() or source.is_symlink() or key.stat().st_size != 32:
        raise ValueError('Missing or unsafe database or key')
    dest = stage / 'novel.db'
    deadline = time.monotonic() + 120

    def progress(*_):
        if time.monotonic() > deadline:
            raise TimeoutError('Database busy for two minutes')

    # Includes committed WAL frames. Copying novel.db alone would miss recent work.
    # A clean shutdown can leave WAL mode without sidecars. macOS SQLite
    # cannot always open that state read-only. Use a stable private copy.
    sidecars = [Path(str(source)+suffix) for suffix in ('-wal','-shm','-journal')]
    if not any(p.exists() for p in sidecars):
        before = source.stat()
        shutil.copyfile(source, dest)
        if (any(p.exists() for p in sidecars) or source.stat().st_mtime_ns != before.st_mtime_ns
                or digest(dest) != digest(source) or any(p.exists() for p in sidecars)):
            raise ValueError('Database activity during closed-file snapshot. Retry.')
        with contextlib.closing(sqlite3.connect(dest)) as db:
            db.execute('PRAGMA journal_mode=DELETE')
    else:
        with contextlib.closing(sqlite3.connect(source.as_uri() + '?mode=ro', uri=True)) as live:
            live.execute('PRAGMA query_only=ON')
            with contextlib.closing(sqlite3.connect(dest)) as db:
                live.backup(db, pages=128, progress=progress)
                db.execute('PRAGMA journal_mode=DELETE')
    counts = verify(dest)
    files = {'novel.db': dest}
    def fail(error):
        raise error

    for base, dirs, names in os.walk(data, onerror=fail):
        folder = Path(base)
        if folder == data:
            dirs[:] = [name for name in dirs if name != 'backups']
        for name in dirs + names:
            if (folder / name).is_symlink():
                raise ValueError('Unexpected symlink in data folder')
        for name in names:
            if folder == data and (name in ('novel.db','secret.key') or name.startswith('novel.db-') or name.endswith('.log')):
                continue
            src = folder / name
            rel = src.relative_to(data)
            copy = stage / rel
            copy.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(src, copy)
            files[rel.as_posix()] = copy

    # Keep key material out of the archives. Never overwrite a previous key.
    keys = root / 'keys'
    keys.mkdir(exist_ok=True, mode=0o700)
    key_id = digest(key)
    saved_key = keys / (key_id + '.key')
    if not saved_key.exists():
        tmp = stage / 'saved-key'
        shutil.copyfile(key, tmp)
        tmp.chmod(0o400)
        if digest(tmp) != key_id:
            raise ValueError('Key changed during snapshot')
        os.link(tmp, saved_key)
    if digest(saved_key) != key_id:
        raise ValueError('Saved key failed verification')
    hashes = {name: digest(path) for name, path in files.items()}
    info = {'ok': True, 'checked': now(), 'counts': counts}
    for last in sorted(root.glob('20*.zip'), reverse=True)[:1]:
        try:
            with zipfile.ZipFile(last) as archive:
                meta = json.loads(archive.read('manifest.json'))
                archive_time(last.name)
                if (not last.is_symlink() and meta['files'] == hashes and meta['key'] == key_id
                        and all(hashlib.sha256(archive.read(n)).hexdigest() == h for n,h in hashes.items())):
                    return dict(info, archive=last.name, created=meta['created'], changed=False)
        except (OSError, ValueError, KeyError, zipfile.BadZipFile):
            pass  # Preserve the suspect file and publish a fresh copy.
    manifest = {'created': now(), 'files': hashes, 'key': key_id, 'counts': counts}
    filename = datetime.datetime.now(datetime.timezone.utc).strftime('%Y%m%dT%H%M%S.%fZ.zip')
    tmp = stage / 'archive.tmp'
    with zipfile.ZipFile(tmp, 'x', compression=zipfile.ZIP_DEFLATED, compresslevel=5) as archive:
        for name, path in files.items():
            archive.write(path, name)
        archive.writestr('manifest.json', json.dumps(manifest))
    with zipfile.ZipFile(tmp) as archive:
        for name, expected in hashes.items():
            if hashlib.sha256(archive.read(name)).hexdigest() != expected:
                raise ValueError('Archive content mismatch')
    tmp.chmod(0o400)
    with tmp.open('rb') as f:
        os.fsync(f.fileno())
    os.link(tmp, root / filename)
    return dict(info, archive=filename, created=manifest['created'], changed=True)


def restore(archive_path, output, *, internal=False):
    # Extraction only. Never swap databases or overwrite a directory.
    output = output.resolve()
    if DATA.resolve() in (output, *output.parents) or (not internal and HOME.resolve() in (output, *output.parents)):
        raise ValueError('Use a new, separate recovery directory')
    if output.exists():
        raise FileExistsError(output)
    with tempfile.TemporaryDirectory(dir=output.parent) as scratch:
        stage = Path(scratch) / 'restored'
        stage.mkdir()
        with zipfile.ZipFile(archive_path) as archive:
            meta = json.loads(archive.read('manifest.json'))
            for name, expected in meta['files'].items():
                dst = stage / name
                if stage not in dst.resolve().parents or '..' in Path(name).parts or Path(name).is_absolute():
                    raise ValueError('Unsafe archive path')
                dst.parent.mkdir(parents=True, exist_ok=True)
                with archive.open(name) as source, dst.open('xb') as f:
                    shutil.copyfileobj(source, f)
                if digest(dst) != expected:
                    raise ValueError('Restored file mismatch')
        key_id = meta['key']
        if len(key_id) != 64 or not all(ch in '0123456789abcdef' for ch in key_id):
            raise ValueError('Invalid key reference')
        key = archive_path.parent / 'keys' / (key_id + '.key')
        if digest(key) != key_id or verify(stage / 'novel.db') != meta['counts']:
            raise ValueError('Restore verification failed')
        shutil.copyfile(key, stage / 'secret.key')
        stage.rename(output)
    return {'verified': True, 'folder': str(output)}


def install(watch=False):
    HOME.mkdir(mode=0o700, parents=True, exist_ok=True)
    HOME.chmod(0o700)
    AGENT.parent.mkdir(parents=True, exist_ok=True)
    spec = {'Label': LABEL, 'RunAtLoad': True, 'StartInterval': 900,
            'ProgramArguments': ['/usr/bin/python3', '-I', str(Path(__file__).resolve()), 'run'],
            'StandardErrorPath': str(HOME / 'errors.log'), 'ProcessType': 'Background'}
    agent = AGENT
    if watch:
        agent = AGENT.with_name(WATCH + '.plist')
        spec['Label'] = WATCH
        spec['ProgramArguments'][-1] = 'watch'
    if agent.exists() and plistlib.loads(agent.read_bytes()) != spec:
        raise FileExistsError('An existing backup agent has different settings')
    if not agent.exists():
        with agent.open('xb') as f:
            plistlib.dump(spec, f)
    return {'agent': str(agent)}


if __name__ == '__main__':
    os.umask(0o077)
    parser = argparse.ArgumentParser()
    parser.add_argument('action', choices=['run','milestone','migration','protect','drill',
                                           'status','watch','restore','install','install-watch'])
    parser.add_argument('paths', nargs='*', type=Path)
    args = parser.parse_args()
    try:
        if args.action == 'status':
            result = health(HOME)
        elif args.action == 'watch':
            result = monitor(HOME)
        elif args.action in ('install', 'install-watch'):
            result = install(args.action == 'install-watch')
        elif args.action == 'restore':
            if len(args.paths) != 2:
                parser.error('restore requires archive and new output folder')
            result = restore(*args.paths)
        else:
            result = snapshot(DATA, HOME, args.action)
    except Exception:
        notify('Backup check failed. Check Reefnote backup status and disk space.')
        raise
    print(json.dumps(result, indent=2))
    if not result.get('ok', True):
        sys.exit(1)

