param(
  [ValidateSet('cpu','cuda')][string]$Device = 'cpu',
  [string]$Listen = '127.0.0.1'
)
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
if (!(Test-Path -LiteralPath 'model\config.yaml')) {
  hf download pyannote/speaker-diarization-community-1 --local-dir model
  if ($LASTEXITCODE -ne 0) { throw 'Check your Hugging Face login and accept Community-1 access terms.' }
}
if (Test-Path -LiteralPath 'service.token') {
  $env:AUDIO_ANALYSIS_TOKEN = (Get-Content -Raw -LiteralPath 'service.token').Trim()
}
& .\.venv\Scripts\python.exe server.py --device $Device --host $Listen
