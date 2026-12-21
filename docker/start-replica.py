#!/usr/bin/python3
"""Run as root on a replica. The SSM SecureString contains a JSON object."""
import json
import os
import subprocess
import sys

import boto3
from botocore.exceptions import ClientError

allowed = {
    "PG_DATABASE_URL", "ENCRYPTION_KEY", "FALLBACK_ENCRYPTION_KEY", "APP_SECRET",
    "REDIS_URL", "REDIS_CACHE_PREFIX", "PORTAL_REDIS_URL", "PORTAL_SESSION_PREFIX",
    "SERVER_URL", "AUTH_COOKIE_ALLOWED_ORIGINS", "STORAGE_S3_NAME", "STORAGE_S3_REGION",
    "PG_SSL_ALLOW_SELF_SIGNED", "PG_POOL_IDLE_TIMEOUT_MS",
    "PG_POOL_MAX_CONNECTIONS_SERVER", "PG_POOL_MAX_CONNECTIONS_WORKER",
    "PG_POOL_MAX_CONNECTIONS_PORTAL",
}
required = {"SERVER_URL", "AUTH_COOKIE_ALLOWED_ORIGINS", "ENCRYPTION_KEY",
            "PG_DATABASE_URL", "REDIS_URL", "STORAGE_S3_NAME"}

try:
    response = boto3.client("ssm", region_name="us-east-1").get_parameter(
        Name="/esports-crm/replica/v1", WithDecryption=True)["Parameter"]
    if response["Type"] != "SecureString":
        sys.exit("Expected SecureString")
    config = json.loads(response["Value"])
    if not isinstance(config, dict) or set(config) - allowed:
        sys.exit("Unexpected replica configuration")
    if not all(isinstance(v, str) and "\x00" not in v for v in config.values()):
        sys.exit("Expected string values")
    if not all(config.get(k) for k in required):
        sys.exit("Missing required replica configuration")
except ClientError as err:
    sys.exit("Parameter Store: " + err.response["Error"]["Code"])
except (ValueError, KeyError):
    sys.exit("Invalid parameter format")

os.chdir("/opt/esports-crm")
cmd = ["/usr/bin/docker", "compose", "--env-file", "/dev/null",
       "-f", "compose.aws.yml", "up", "-d", "--no-build", "--pull", "never",
       "--wait", "--wait-timeout", "240"]
# Avoid recording rendered settings in cloud-init or systemd logs.
result = subprocess.run(cmd, env={"PATH": "/usr/bin:/bin", "HOME": "/root", **config},
                        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
if result.returncode:
    sys.exit("Compose failed; inspect docker ps and the service status")
