import boto3,os,subprocess,urllib.parse,json,datetime,pathlib,sys
os.umask(0o077)
state=pathlib.Path('/var/lib/esports-crm-cd')
state.mkdir(exist_ok=True,mode=0o700)
config=json.loads(boto3.client('ssm',region_name='us-east-1').get_parameter(Name='/esports-crm/replica/v1',WithDecryption=True)['Parameter']['Value'])
url=urllib.parse.urlsplit(config['PG_DATABASE_URL'])
assert url.port==5432 and url.hostname.endswith('pooler.supabase.com')
env={**os.environ,'PGHOST':url.hostname,'PGPORT':'5432','PGUSER':urllib.parse.unquote(url.username),'PGDATABASE':url.path[1:],'PGPASSWORD':urllib.parse.unquote(url.password),'PGSSLMODE':'require','PGCONNECT_TIMEOUT':'12'}
cmd=['docker','run','--rm','-i']
for key in ('PGHOST','PGPORT','PGUSER','PGPASSWORD','PGDATABASE','PGSSLMODE','PGCONNECT_TIMEOUT'): cmd.extend(['-e',key])
cmd+=['postgres:17-alpine']
def call(args,**kw):
 p=subprocess.run(cmd+args,env=env,stderr=subprocess.PIPE,**kw)
 if p.returncode:
  print(args[0],'error',p.returncode,[s for s in ('authentication failed','connection failed','permission denied','does not exist','timeout','version mismatch','no password','must be owner','cannot drop','already exists','syntax error') if s in p.stderr.decode(errors='replace')])
  raise SystemExit(1)
 return p
def query(sql):
 return call(['psql','-XAtq','-v','ON_ERROR_STOP=1'],input=sql.encode(),stdout=subprocess.PIPE).stdout.decode().strip()
def get_workspace():
 workspace=query('select "databaseSchema" from core.workspace where "deletedAt" is null;')
 import re
 if not re.fullmatch('workspace_[a-z0-9]+',workspace):raise RuntimeError('Ambiguous workspace')
 return workspace
def backup(workspace):
 path=state/('before-'+datetime.datetime.now(datetime.timezone.utc).strftime('%Y%m%d-%H%M%S')+'.dump')
 with path.open('xb') as f:
  call(['pg_dump','--lock-wait-timeout=10s','-Fc','-n','public','-n','core','-n',workspace],stdout=f)
 with path.open('rb') as f:
  toc=call(['pg_restore','--list'],stdin=f,stdout=subprocess.PIPE).stdout
 assert all(name in toc for name in (b'portal_team_applications',b'portal_player_accounts',b'_player',b'opportunity'))
 print(path.name,path.stat().st_size,'bytes',len(toc.splitlines()),'TOC lines')
 return path
