import base64, boto3, hashlib, json, os, pathlib, re, subprocess, sys, time, urllib.request
from pathlib import Path

def client(name):
    return boto3.client(name, region_name='us-east-1')

asg = client('autoscaling')
ec2 = client('ec2')
ssm = client('ssm')
elb = client('elbv2')
s3 = client('s3')
group = 'esports-crm-app-auto-scaling-group'
template = 'esports-crm-app-lt'
repo = 'QiQi-IS-A-DEV/esport-crm'
branch = 'hq/aws-ha'
base = 'https://api.github.com/repos/' + repo
state = Path('/var/lib/esports-crm-cd')
root = Path(__file__).resolve().parent

def require(ok, reason):
    if not ok:
        raise RuntimeError(reason)

def github(path):
    request = urllib.request.Request(base + path, headers={'User-Agent': 'esports-crm-deploy', 'Cache-Control':'no-cache'})
    with urllib.request.urlopen(request, timeout=20) as response:
        return json.load(response)

def fleet():
    g = asg.describe_auto_scaling_groups(AutoScalingGroupNames=[group])['AutoScalingGroups'][0]
    require(g['HealthCheckType']=='EC2' and g['LaunchTemplate']['LaunchTemplateName']==template
            and g['LaunchTemplate']['Version'].isdigit() and g['DesiredCapacity']==len(g['Instances'])==2
            and len(g['TargetGroupARNs'])==1 and all(i['LifecycleState']=='InService' and i['HealthStatus']=='Healthy'
            for i in g['Instances']), 'Unexpected or unstable Auto Scaling group')
    return sorted(i['InstanceId'] for i in g['Instances']), g['TargetGroupARNs'][0], g['LaunchTemplate']['Version']

def command(nodes, script, timeout=300):
    cid = ssm.send_command(InstanceIds=nodes, DocumentName='AWS-RunShellScript', TimeoutSeconds=60,
        Parameters={'commands':['set -eu\n'+script], 'executionTimeout':[str(timeout)]})['Command']['CommandId']
    print('SSM',cid,flush=True)
    for _ in range((timeout+70)//3):
        time.sleep(3)
        inv = ssm.list_command_invocations(CommandId=cid,Details=True)['CommandInvocations']
        if len(inv)==len(nodes) and all(i['Status'] not in ('Pending','InProgress','Delayed') for i in inv):
            require(all(i['Status']=='Success' for i in inv),'SSM failed: '+cid)
            return [i['CommandPlugins'][0]['Output'].strip() for i in inv]
    raise TimeoutError(cid)

import tempfile, zipfile, shutil, urllib.parse


def candidate():
    # One public request per idle poll. Never rely on tag ownership alone.
    for release in github('/releases?per_page=20'):
        m = re.fullmatch(r'portal-(\d+)-(\d+)', release['tag_name'])
        if m and release['prerelease'] and release['author']['login']=='github-actions[bot]':
            return release, m.groups()

def authorize(release, run_id, attempt):
    url='/actions/runs/'+run_id
    run=github(url)
    sha=run['head_sha']
    require(run['workflow_id']==463465742 and run['event']=='push' and run['head_branch']==branch
            and run['head_repository']['id']==1483382109 and re.fullmatch('[0-9a-f]{40}',sha)
            and str(run['run_attempt'])==attempt and run['conclusion']=='success'
            and github('/git/ref/heads/'+branch)['object']['sha']==sha, 'Stale or unsuccessful workflow')
    require(any(a['state']=='approved' and a['user']['id']==223868079 and
                any(e['id']==31688854475 for e in a['environments'])
                for a in github(url+'/approvals')), 'Missing owner approval')
    artifact, = github(url+'/artifacts')['artifacts']
    require(artifact['name']=='portal-'+sha and not artifact['expired'], 'Missing CI package')
    return sha,artifact['digest']

def cache(release,sha,expected):
    asset,=release['assets']
    require(asset['name']=='portal.cms' and asset['size']<250_000_000, 'Unexpected asset')
    url='https://github.com/'+repo+'/releases/download/'+release['tag_name']+'/portal.cms'
    with tempfile.TemporaryDirectory(dir=state) as tmp:
        envelope=Path(tmp)/'portal.cms'
        archive=Path(tmp)/'portal.zip'
        image=Path(tmp)/'portal.tar.gz'
        with urllib.request.urlopen(url,timeout=90) as r, envelope.open('wb') as f:
            shutil.copyfileobj(r,f)
        subprocess.run(['openssl','cms','-decrypt','-binary','-inform','DER','-in',envelope,
                        '-recip',state/'release.pem','-inkey',state/'release.key','-out',archive],check=True)
        with archive.open('rb') as f:
            require('sha256:'+hashlib.file_digest(f,'sha256').hexdigest()==expected,'Wrong CI artifact')
        with zipfile.ZipFile(archive) as z:
            require(z.getinfo(image.name).file_size<250_000_000,'Oversized image')
            with z.open(image.name) as r, image.open('wb') as f:
                shutil.copyfileobj(r,f)
            with image.open('rb') as f:
                digest=hashlib.file_digest(f,'sha256').hexdigest()
            require(z.read('portal.sha256').split()[0].decode()==digest,'Wrong image checksum')
        bucket=ssm.get_parameter(Name='/esports-crm/cd/bucket')['Parameter']['Value']
        s3.upload_file(str(image),bucket,'portal-releases/'+digest+'.tar.gz',ExtraArgs={'Metadata':{'revision':sha}})
        return digest

def healthy(tg):
    return {i['Target']['Id'] for i in elb.describe_target_health(TargetGroupArn=tg)['TargetHealthDescriptions']
            if i['TargetHealth']['State']=='healthy'}

def switch(node,tag):
    require(re.fullmatch(r'[\w.-]+',tag),'Bad image')
    command([node],"""cd /opt/esports-crm
docker image inspect esports-crm-portal:TAG >/dev/null
grep -q 'PORTAL_DB_MODE: replica' compose.aws.yml
sed -i -E 's/^    image: esports-crm-portal:.+$/    image: esports-crm-portal:TAG/' compose.aws.yml
python3 - <<'PY'
import boto3,json,os,subprocess
env=json.loads(boto3.client('ssm',region_name='us-east-1').get_parameter(Name='/esports-crm/replica/v1',WithDecryption=True)['Parameter']['Value'])
subprocess.run(['docker','compose','--env-file','/dev/null','-f','compose.aws.yml','up','-d','--no-deps','--no-build','--pull','never','--wait','--wait-timeout','120','portal'],env={'PATH':'/usr/bin:/bin','HOME':'/root',**env},check=True,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
PY
test "$(docker inspect --format '{{.Config.Image}}' esports-crm-portal)" = 'esports-crm-portal:TAG'
curl --retry 6 --retry-all-errors --retry-delay 3 --max-time 5 -fsS http://localhost/portal-api/readyz | python3 -c "import sys,json;sys.exit(json.load(sys.stdin).get('status')!='ready')"
""".replace('TAG',tag))

def roll(node,other,tg,tag,previous):
    require({node,other}<=healthy(tg),'Need two healthy servers')
    target={'TargetGroupArn':tg,'Targets':[{'Id':node,'Port':80}]}
    elb.deregister_targets(**target)
    try:
        for _ in range(75):
            status=elb.describe_target_health(**target)['TargetHealthDescriptions']
            if not status or status[0]['TargetHealth']['State']=='unused':
                break
            time.sleep(5)
        else:
            raise TimeoutError('Drain timeout')
        require(other in healthy(tg),'Other node unavailable')
        try:
            switch(node,tag)
        except Exception:
            switch(node,previous)
            raise
    finally:
        elb.register_targets(**target)
    elb.get_waiter('target_in_service').wait(**target,WaiterConfig={'Delay':5,'MaxAttempts':40})

def boot(sha,digest):
    data=(root/'replica-user-data.sh').read_text()
    token='touch /etc/esports-crm-replica'
    require(data.count(token)==1,'Invalid boot template')
    setup=f"FIRST_BOOT=yes python3 - {sha} {digest} <<'STAGE'\n"+(root/'stage.py').read_text()+"\nSTAGE\n"
    data=data.replace(token,setup+token)
    return str(ec2.create_launch_template_version(LaunchTemplateName=template,SourceVersion='2',
        VersionDescription='Portal '+sha,LaunchTemplateData={'UserData':base64.b64encode(data.encode()).decode()}
        )['LaunchTemplateVersion']['VersionNumber'])

def migrate():
    from db import backup, query, get_workspace
    workspace=get_workspace()
    check="""select (to_regclass('public.portal_player_history') is not null)::int+
        (to_regclass('public.uq_portal_pending_application') is not null)::int+
        (to_regclass('public.uq_portal_player_account') is not null)::int+
        (exists(select from information_schema.columns where table_schema='public' and
        table_name='portal_team_applications' and column_name='rejection_reason'))::int;"""
    found=query(check)
    if found=='4':
        return
    require(found=='0','Partial schema, inspect before continuing')
    backup(workspace)
    sql=(root/'de33508.sql').read_text().strip().replace('workspace_5agrwstdpuqi9zvpqnf34asqx',workspace)
    require(sql.endswith('ROLLBACK;'),'Unexpected migration')
    guard="""LOCK TABLE public.portal_team_applications, public.portal_player_accounts IN SHARE ROW EXCLUSIVE MODE;
DO $guarded$ BEGIN
 IF EXISTS (SELECT FROM public.portal_team_applications WHERE status='PENDING' GROUP BY player_id,team_id HAVING count(*)>1)
 OR EXISTS (SELECT FROM public.portal_player_accounts WHERE player_id IS NOT NULL GROUP BY player_id HAVING count(*)>1)
 THEN RAISE EXCEPTION 'Conflicting records'; END IF;
END; $guarded$;"""
    sql=sql.replace('DO $verify$',guard+'\nDO $verify$',1)
    query(sql[:-len('ROLLBACK;')]+'COMMIT;')
    require(query(check)=='4','Migration incomplete')

def update_template(version):
    asg.update_auto_scaling_group(AutoScalingGroupName=group,LaunchTemplate={'LaunchTemplateName':template,'Version':version})

def main():
    found=candidate()
    if not found:
        return
    release,(run_id,attempt)=found
    ticket=release['tag_name']
    marker=state/ticket
    if marker.exists() or (state/'paused').exists():
        return
    sha,expected=authorize(release,run_id,attempt)
    print('Authorized',ticket,sha,flush=True)
    nodes,tg,version=fleet()
    require(set(nodes)==healthy(tg),'Unexpected ALB targets')
    old=command(nodes,"docker inspect --format '{{.Config.Image}}' esports-crm-portal")
    require(len(set(old))==1 and old[0].startswith('esports-crm-portal:'),'Mixed versions')
    previous=old[0].split(':')[1]
    digest=cache(release,sha,expected)
    command(nodes,f"python3 - {sha} {digest} <<'STAGE'\n"+(root/'stage.py').read_text()+"\nSTAGE")
    new=boot(sha,digest)
    require(fleet()==(nodes,tg,version) and github('/git/ref/heads/'+branch)['object']['sha']==sha,'Fleet or branch changed')
    record={'ticket':ticket,'previous':previous,'sha':sha,'from':version,'to':new,'nodes':nodes}
    paused=state/'paused'
    paused.write_text(json.dumps(record))
    done=[]
    try:
        migrate()
        for node,other in [nodes,nodes[::-1]]:
            require(fleet()==(nodes,tg,version),'Fleet changed')
            done.append((node,other))
            roll(node,other,tg,sha,previous)
        require(fleet()==(nodes,tg,version) and set(nodes)==healthy(tg),'Fleet changed')
        update_template(new)
        require(fleet()==(nodes,tg,new),'Template update not confirmed')
    except Exception:
        if fleet()[2]==new:
            update_template(version)
        for node,other in reversed(done):
            if node not in healthy(tg):
                switch(node,previous)
                elb.register_targets(TargetGroupArn=tg,Targets=[{'Id':node,'Port':80}])
                elb.get_waiter('target_in_service').wait(TargetGroupArn=tg,Targets=[{'Id':node,'Port':80}])
            else:
                roll(node,other,tg,previous,previous)
        raise
    paused.rename(marker)
    print('Deployed',record)

if __name__=='__main__':
    main()
