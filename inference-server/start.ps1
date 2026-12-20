param(
  [ValidateSet('cpu','cuda')][string]$Device = 'cpu',
  [string]$Listen = '127.0.0.1',
  [int]$Port = 5761,
  [string]$Python = "$PSScriptRoot\.venv\Scripts\python.exe",
  [string]$Model = "$PSScriptRoot\model",
  [string]$AsrModel,
  [string]$AsrRevision,
  [ValidateSet('automatic','performance','saving','external')][string]$MemoryMode,
  [string]$PolyStrataModel,
  [int]$PolyStrataPort = 8780,
  [string]$Config = $PSScriptRoot
)
$ErrorActionPreference = 'Stop'
$extra = @()
if ($AsrModel) { $extra = @('--asr-model', $AsrModel) }
if ($MemoryMode) { $extra += @('--memory-mode', $MemoryMode.ToLowerInvariant()) }
if ($AsrRevision) { $extra += @('--asr-revision', $AsrRevision) }
if ($PolyStrataModel) { $extra += @('--polystrata-model', $PolyStrataModel, '--polystrata-port', $PolyStrataPort) }
& $Python "$PSScriptRoot\server.py" --device $Device --host $Listen --port $Port --config $Config --model $Model @extra
if ($LASTEXITCODE -ne 0) { throw 'Inference Server stopped unexpectedly.' }
