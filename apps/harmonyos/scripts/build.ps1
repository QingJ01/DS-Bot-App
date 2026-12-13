param(
  [string]$DevEcoHome = 'D:\program files\Huawei\DevEco Studio',
  [string]$LogPath = ''
)
$ErrorActionPreference = 'Stop'
$project = Split-Path -Parent $PSScriptRoot
$launcher = Join-Path $DevEcoHome 'tools\hvigor\bin\hvigorw.bat'
if (!(Test-Path -LiteralPath $launcher)) { throw "DevEco hvigor not found at $launcher" }
$env:JAVA_HOME = Join-Path $DevEcoHome 'jbr'
$env:DEVECO_SDK_HOME = Join-Path $DevEcoHome 'sdk'
$env:HVIGOR_USER_HOME = Join-Path $project '.hvigor\user-home'
$env:PATH = (Join-Path $DevEcoHome 'tools\node') + ';' + $env:PATH
$PSDefaultParameterValues['Out-File:Encoding'] = 'utf8'
Push-Location $project
try {
  if ($LogPath) {
    # Windows PowerShell wraps native stderr as ErrorRecords; keep hvigor's own exit code authoritative.
    $ErrorActionPreference = 'Continue'
    & $launcher --mode module -p product=default -p module=entry@default assembleHap --no-daemon *> $LogPath
  } else {
    $ErrorActionPreference = 'Continue'
    & $launcher --mode module -p product=default -p module=entry@default assembleHap --no-daemon
  }
  $result = $LASTEXITCODE
} finally { Pop-Location }
exit $result
