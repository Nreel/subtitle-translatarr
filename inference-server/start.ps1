param(
  [ValidateSet('cpu','cuda')][string]$Device = 'cpu',
  [string]$Listen = '127.0.0.1',
  [int]$Port = 5761,
  [string]$Python = "$PSScriptRoot\.venv\Scripts\python.exe",
  [string]$Model = "$PSScriptRoot\model",
  [string]$Config = $PSScriptRoot
)
$ErrorActionPreference = 'Stop'
& $Python "$PSScriptRoot\server.py" --device $Device --host $Listen --port $Port --config $Config --model $Model
if ($LASTEXITCODE -ne 0) { throw 'Inference Server stopped unexpectedly.' }
