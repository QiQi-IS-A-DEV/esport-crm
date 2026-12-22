# Read-only comparison of the Portal's local Compose target and the running EC2 Portal.
[CmdletBinding()]
param(
    [string]$CrmHost,
    [string]$KeyFile
)
$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
if (-not $KeyFile) { $KeyFile = Join-Path $projectRoot 'esports-crm-key.pem' }
if (-not $CrmHost) {
    $guide = Get-Content -Raw -LiteralPath (Join-Path $projectRoot 'docs/aws-ec2-guide.md')
    $CrmHost = [regex]::Match($guide, 'ubuntu@(\d+\.\d+\.\d+\.\d+)').Groups[1].Value
}
if ($CrmHost -notmatch '^[a-zA-Z0-9][a-zA-Z0-9.-]*$') { throw 'Provide the CRM host using -CrmHost.' }
if (-not (Test-Path -LiteralPath $KeyFile -PathType Leaf)) { throw 'Provide the project SSH key path using -KeyFile.' }

Push-Location -LiteralPath $projectRoot
try {
    # Keep rendered environment values in memory. Never echo the Compose model.
    $modelText = docker compose --env-file .env -f docker-compose.yml config --format json 2>$null
    if ($LASTEXITCODE -ne 0) { throw 'Could not resolve the local Docker Compose configuration.' }
    try {
        $model = ($modelText -join [Environment]::NewLine) | ConvertFrom-Json
        $dbUrl = [uri]$model.services.portal.environment.PG_DATABASE_URL
        if ($dbUrl.Scheme -notin 'postgres','postgresql') { throw 'Invalid scheme' }
        if ($model.services.server.environment.PG_DATABASE_URL -ne $model.services.portal.environment.PG_DATABASE_URL) { throw 'Mixed configuration' }
        $userPart = [uri]::UnescapeDataString(($dbUrl.UserInfo -split ':',2)[0])
        if ($dbUrl.Host -match '\.pooler\.supabase\.com$' -and $userPart -match '\.([a-z0-9]+)$') {
            $identity = 'supabase|' + $Matches[1]
        } elseif ($dbUrl.Host -match '^db\.([a-z0-9]+)\.supabase\.co$') {
            $identity = 'supabase|' + $Matches[1]
        } else {
            $port = if ($dbUrl.Port -gt 0) { $dbUrl.Port } else { 5432 }
            $identity = $dbUrl.Host + '|' + $port
        }
        $identity += '|' + $dbUrl.AbsolutePath
        $hasher = [Security.Cryptography.SHA256]::Create()
        try {
            $localHash = [BitConverter]::ToString($hasher.ComputeHash([Text.Encoding]::UTF8.GetBytes($identity))).Replace('-','').ToLowerInvariant()
        } finally { $hasher.Dispose() }
    } catch { throw 'Could not identify the local DB. Check PG_DATABASE_URL privately.' }
    # Node accepts both Windows and Unix line endings. Keep the SSH command
    # fixed and pipe only JavaScript to stdin, without a remote shell filter.
    $remoteRead = @'
try {
  const u = new URL(process.env.PG_DATABASE_URL);
  const ref = u.hostname.endsWith('.pooler.supabase.com')
    ? decodeURIComponent(u.username).match(/\.([a-z0-9]+)$/i)?.[1]
    : u.hostname.match(/^db\.([a-z0-9]+)\.supabase\.co$/i)?.[1];
  const identity = (ref ? 'supabase|' + ref : u.hostname + '|' + (u.port || '5432')) + '|' + u.pathname;
  console.log(require('node:crypto').createHash('sha256').update(identity).digest('hex'));
} catch { process.exitCode = 1; }
'@
    $result = $remoteRead | ssh -o BatchMode=yes -o IdentitiesOnly=yes -o StrictHostKeyChecking=yes -o ConnectTimeout=7 -o UpdateHostKeys=no -i $KeyFile "ubuntu@$CrmHost" 'docker exec -i esports-crm-portal node -'
    $remoteHashes = @(@($result) -match '^[a-f0-9]{64}$')
    if ($LASTEXITCODE -ne 0 -or $remoteHashes.Count -ne 1) {
        throw 'UNKNOWN - check the Lab, EC2 state, trusted host, SSH access and Portal container.'
    }
    if ($remoteHashes[0] -eq $localHash) {
        Write-Output 'SAME - treat local and AWS as sharing a database.'
    } else {
        Write-Output 'DIFFERENT - confirm project and database names before assuming isolation.'
    }
} finally {
    Pop-Location
}
