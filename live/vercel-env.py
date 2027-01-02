"""Configure the production relay without putting secrets into shell arguments."""
from pathlib import Path
import json, os, re, subprocess
socket=Path.home()/'Library/Application Support/DeployForge/ts.sock'
status=json.loads(subprocess.check_output(['tailscale','--socket='+str(socket),'status','--json']))
host=status['Self']['DNSName'].rstrip('.')
assert status['BackendState']=='Running' and re.fullmatch(r'deployforge(?:-[0-9]+)?\.[a-z0-9-]+\.ts\.net',host)
key=Path('.local/live/signing').read_text().strip()
assert re.fullmatch(r'[a-f0-9]{64}',key)
for name,value in [('DF_LIVE_KEY',key),('DF_LIVE_URL','https://'+host)]:
    subprocess.run([os.getenv('VERCEL_BIN','vercel'),'env','add',name,'--environment','production',
        '--sensitive','--project','deployforge-portfolio','--scope','prateek-shuklas-projects','--yes'],
        input=value,text=True,check=True,stdout=subprocess.DEVNULL)
    print(name,'configured')
