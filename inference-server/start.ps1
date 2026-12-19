param(
  [ValidateSet('cpu','cuda')][string]$Device = 'cpu',
  [string]$Listen = '127.0.0.1',
  [int]$Port = 5761,
  [string]$Python = "$PSScriptRoot\.venv\Scripts\python.exe",
  [string]$Model = "$PSScriptRoot\model",
  [string]$AsrModel,
  [string]$Config = $PSScriptRoot
)
$ErrorActionPreference = 'Stop'
$extra = @()
if ($AsrModel) { $extra = @('--asr-model', $AsrModel) }
& $Python "$PSScriptRoot\server.py" --device $Device --host $Listen --port $Port --config $Config --model $Model @extra
if ($LASTEXITCODE -ne 0) { throw 'Inference Server stopped unexpectedly.' }
