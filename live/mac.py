"""Operate only the DeployForge login agents and their dedicated userspace node."""
import json
import os
from pathlib import Path
import plistlib
from subprocess import run, TimeoutExpired, CalledProcessError
import sys
import time

os.umask(0o077)
project = Path(__file__).resolve().parent.parent
os.chdir(project)
state = Path.home() / 'Library/Application Support/DeployForge'
local = project / '.local/live'
agents = Path.home() / 'Library/LaunchAgents'
domain = 'gui/' + str(os.getuid())
ts = ['/opt/homebrew/bin/tailscale', '--socket=' + str(state / 'ts.sock')]
daemon = 'dev.deployforge.funnel'
service = 'dev.deployforge.live'
enabled = local / 'enabled'


def loaded(label):
    return run(['launchctl', 'print', domain + '/' + label], capture_output=True).returncode == 0


def boot(label, argv):
    if loaded(label):
        return
    agents.mkdir(exist_ok=True)
    state.mkdir(mode=0o700, exist_ok=True)
    path = agents / (label + '.plist')
    config = dict(Label=label, ProgramArguments=argv, RunAtLoad=True, KeepAlive=True,
                  ThrottleInterval=15, Umask=0o077, StandardErrorPath=str(state / (label + '.log')),
                  EnvironmentVariables={'PATH': '/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin'})
    if label == service:
        config['WorkingDirectory'] = str(project)
    if path.is_symlink():
        raise SystemExit('Unexpected agent symlink')
    with path.open('wb') as f:
        plistlib.dump(config, f)
    run(['launchctl', 'bootstrap', domain, str(path)], check=True)


def stop(label):
    if loaded(label):
        run(['launchctl', 'bootout', domain + '/' + label], check=True)
    (agents / (label + '.plist')).unlink(missing_ok=True)
    for _ in range(60):
        if not loaded(label):
            return
        time.sleep(.2)
    raise SystemExit(label + ' is still shutting down. Check ./democtl status.')


def query(*args):
    try:
        reply = run(ts + list(args) + ['--json'], capture_output=True, timeout=4)
        if reply.returncode == 0:
            return json.loads(reply.stdout) or {}
    except (TimeoutExpired, ValueError, OSError):
        pass
    return {}


def tunnel():
    boot(daemon, ['/opt/homebrew/bin/tailscaled', '--tun=userspace-networking',
                  '--no-logs-no-support', '--statedir=' + str(state),
                  '--socket=' + str(state / 'ts.sock'), '--port=0'])
    for _ in range(40):
        if (state / 'ts.sock').exists() and query('status').get('BackendState'):
            return
        time.sleep(.25)
    raise SystemExit('The dedicated Tailscale node has not started.')


def start():
    run(['node', 'live/setup.cjs'], check=True)
    boot(service, ['/opt/homebrew/bin/node', str(project / 'live/supervise.cjs')])
    (local / 'start').touch()


def online():
    for _ in range(60):
        pid = local / 'bridge.pid'
        if (pid.exists() and run(['/usr/sbin/lsof', '-nP', '-a', '-p', pid.read_text().strip(),
                                '-iTCP@127.0.0.1:4187', '-sTCP:LISTEN'],
                                capture_output=True).returncode == 0
                and query('status').get('BackendState') == 'Running'):
            break
        time.sleep(.25)
    else:
        raise SystemExit('Gateway or node unavailable. Check ./democtl status and ./democtl login.')
    run(ts + ['funnel', '--bg', '--https=443', 'http://127.0.0.1:4187'],
        check=True, timeout=25, capture_output=True)
    if not enabled.exists():
        enabled.touch()


def disable():
    enabled.unlink(missing_ok=True)
    print('Public requests disabled.', flush=True)
    if loaded(daemon):
        try:
            run(ts + ['funnel', 'reset'], check=True, timeout=15, capture_output=True)
        except (TimeoutExpired, CalledProcessError, OSError):
            stop(daemon)


def drain():
    # Keep the worker available for label-checked cleanup. Never prune a Docker host.
    pending = local / 'cleanup'
    if not (pending.exists() or (local / 'activity').exists()):
        return
    pending.touch()
    if not loaded(service) or (local / 'paused').exists():
        start()
    print('Waiting for automatic removal of sample releases…', flush=True)
    for _ in range(240):
        if not pending.exists() and not (local / 'activity').exists():
            return
        time.sleep(1)
    raise SystemExit('Cleanup pending. The local worker will keep retrying. Check ./democtl status.')


def status():
    running = loaded(daemon)
    node = query('status').get('BackendState', 'Unavailable') if running else 'Stopped'
    config = query('funnel', 'status') if running else {}
    funnel = any(config.get('AllowFunnel', {}).values())
    print('Demo agent:', 'Running' if loaded(service) else 'Stopped', '| Tailscale:', node,
          '| Funnel:', 'Configured' if funnel else 'Off',
          '| Gateway permission:', 'Enabled' if enabled.exists() else 'Disabled')
    print('Sample cleanup:', 'pending' if (local / 'cleanup').exists()
          else 'scheduled after 30 minutes' if (local / 'activity').exists() else 'idle', flush=True)
    if loaded(service):
        run(['node', '-e', 'require("./live/health.cjs").ready().then(console.log)'], check=True)
    else:
        print('Demo offline. Shared local services are managed separately.')


cmd = sys.argv[1] if len(sys.argv) > 1 else 'status'
if cmd == 'login':
    tunnel()
    run(ts + ['up', '--hostname=deployforge', '--accept-dns=false', '--accept-routes=false'], check=True)
elif cmd in ('start', 'on'):
    tunnel()
    if cmd == 'start' or not loaded(service):
        start()
    online()
    if cmd == 'start':
        status()
elif cmd in ('off', 'stop'):
    disable()
    if cmd == 'stop':
        stop(daemon)
        drain()
        stop(service)
        (local / 'starting').unlink(missing_ok=True)
        print('Stopped both demo login agents. Shared DeployForge services and data preserved.')
elif cmd == 'key':
    if not sys.stdout.isatty():
        raise SystemExit('Show the operator key only in your private terminal.')
    print((local / 'operator').read_text().strip())
elif cmd == 'status':
    status()
else:
    raise SystemExit('Use ./democtl start, stop, status, off, on, login or key.')
