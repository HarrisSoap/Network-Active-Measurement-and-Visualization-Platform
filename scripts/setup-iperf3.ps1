
# Portable build pinned to Microsoft WinGet ar51an.iPerf3/3.22.1 (x64).
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$folder = Join-Path $root 'tools\iperf3-win64'
if (Test-Path -LiteralPath $folder) {throw 'Destination already exists. Check tools\iperf3-win64 first.'}
$uri = 'https://github.com/ar51an/iperf3-win-builds/releases/download/3.22.1/iperf-3.22.1-win64.zip'
$sha = 'E6E4121D5BFF91D13A07DC84C7CADF222CCA93A5ADCEC3DF21A03CA384604962'
$cache = Join-Path $root 'tools'
New-Item -ItemType Directory -Path $cache -Force | Out-Null
$archive = Join-Path $cache 'iperf-3.22.1-win64.zip'
if (!(Test-Path -LiteralPath $archive)) {
 Invoke-WebRequest -UseBasicParsing -Uri $uri -OutFile $archive -TimeoutSec 60
}
if ((Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash -ne $sha) {throw 'Archive SHA-256 mismatch.'}
Expand-Archive -LiteralPath $archive -DestinationPath $folder
Get-ChildItem -LiteralPath $folder | Select-Object Name, Length
