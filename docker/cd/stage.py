#!/usr/bin/python3
"""Stage one immutable build on an existing replica or at first boot."""
import boto3, hashlib, os, re, subprocess, sys, tempfile
from pathlib import Path

tag, digest = sys.argv[1:]
if not re.fullmatch('[0-9a-f]{40}',tag) or not re.fullmatch('[0-9a-f]{64}',digest):
    raise SystemExit('Bad release identifier')
image = 'esports-crm-portal:' + tag
config = Path('/opt/esports-crm/compose.aws.yml')
def docker(*args):
    return subprocess.check_output(['docker', *args], text=True).strip()
with tempfile.TemporaryDirectory() as folder:
    archive = Path(folder)/'portal.tar.gz'
    ssm = boto3.client('ssm',region_name='us-east-1')
    bucket = ssm.get_parameter(Name='/esports-crm/cd/bucket')['Parameter']['Value']
    boto3.client('s3',region_name='us-east-1').download_file(bucket,'portal-releases/'+digest+'.tar.gz',str(archive))
    with archive.open('rb') as stream:
        if hashlib.file_digest(stream,'sha256').hexdigest()!=digest:
            raise SystemExit('Image checksum mismatch')
    docker('load','-i',str(archive))
    if docker('image','inspect','--format','{{index .Config.Labels "org.opencontainers.image.revision"}}',image)!=tag:
        raise SystemExit('Wrong revision')
if os.getenv('FIRST_BOOT')=='yes':
    text = config.read_text()
    updated, count = re.subn(r'(?m)^    image: esports-crm-portal:[\w.-]+$', '    image: '+image, text)
    if count!=1 or 'PORTAL_DB_MODE: replica' not in text:
        raise SystemExit('Unexpected compose file')
    config.write_text(updated)
