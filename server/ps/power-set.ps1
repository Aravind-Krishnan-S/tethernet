# Switches the Windows power mode (the slider in Settings > System > Power & battery). Runs as the signed-in user;
# Windows allows this without administrator rights. Usage: power-set.ps1 -Mode <guid>
param([Parameter(Mandatory)][Guid]$Mode)

Add-Type -Namespace TetherPower -Name Overlay -MemberDefinition @'
[DllImport("powrprof.dll")] public static extern uint PowerSetActiveOverlayScheme(Guid scheme);
[DllImport("powrprof.dll")] public static extern uint PowerGetEffectiveOverlayScheme(out Guid scheme);
'@
$rc = [TetherPower.Overlay]::PowerSetActiveOverlayScheme($Mode)
$now = [Guid]::Empty
[TetherPower.Overlay]::PowerGetEffectiveOverlayScheme([ref]$now) | Out-Null
@{ rc = $rc; active = "$now" } | ConvertTo-Json -Compress
