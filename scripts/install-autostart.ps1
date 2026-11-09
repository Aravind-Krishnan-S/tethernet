# Makes Tether start by itself when you sign in to Windows, and restart if it ever stops.
# Runs as you (no administrator needed). Undo with:  .\install-autostart.ps1 -Remove
#
# For a hub that stays up, also set Windows to not sleep while plugged in:
#   Settings > System > Power > Screen, sleep & hibernate timeouts > "When plugged in, put my device to sleep after: Never"
param([switch]$Remove, [string]$Port = '7777')

$name = 'Tether'
if ($Remove) { Unregister-ScheduledTask -TaskName $name -Confirm:$false -ErrorAction SilentlyContinue; "Removed the '$name' startup task."; return }

$app = Split-Path -Parent $PSScriptRoot
$node = (Get-Command node -ErrorAction Stop).Source
$action = New-ScheduledTaskAction -Execute $node -Argument '--disable-warning=ExperimentalWarning server/index.js' -WorkingDirectory $app
# Two triggers: at sign-in, and every 5 minutes after that. If Tether is already running the repeat is a no-op
# (MultipleInstances IgnoreNew); if something killed it, the next repeat starts it again. Task Scheduler's own
# "restart on failure" does not catch a process that was terminated from outside.
$trigger = @(
  (New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME),
  (New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 5))
)
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -RestartCount 99 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew
Register-ScheduledTask -TaskName $name -Action $action -Trigger $trigger -Settings $settings -Description 'Tether: monitor and control this computer from your other devices.' -Force | Out-Null
"Registered '$name': starts at sign-in, restarts within a minute if it stops. Start it now with: Start-ScheduledTask -TaskName $name"
