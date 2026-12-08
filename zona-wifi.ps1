# Zona con cobertura inalámbrica de Windows para la tablet del panel.
# Uso: powershell -ExecutionPolicy Bypass -File zona-wifi.ps1 [encender|apagar|estado]
# El nombre y la contraseña de la red se guardan en zona-wifi.json (junto a este archivo).
param([string]$accion = 'estado')

Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and
  $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]
function Esperar($op, [Type]$tipo) {
  $t = $asTask.MakeGenericMethod($tipo).Invoke($null, @($op)); $t.Wait(-1) | Out-Null; $t.Result
}
[void][Windows.Networking.Connectivity.NetworkInformation, Windows.Networking.Connectivity, ContentType = WindowsRuntime]
[void][Windows.Networking.NetworkOperators.NetworkOperatorTetheringManager, Windows.Networking.NetworkOperators, ContentType = WindowsRuntime]
[void][Windows.Networking.NetworkOperators.NetworkOperatorTetheringAccessPointConfiguration, Windows.Networking.NetworkOperators, ContentType = WindowsRuntime]

# Comparte la conexión que da internet (el cable Ethernet).
$perfil = [Windows.Networking.Connectivity.NetworkInformation]::GetInternetConnectionProfile()
if (-not $perfil) { throw 'No hay conexión a internet que compartir' }
$zona = [Windows.Networking.NetworkOperators.NetworkOperatorTetheringManager]::CreateFromConnectionProfile($perfil)

$archivo = Join-Path $PSScriptRoot 'zona-wifi.json'
if ($accion -eq 'encender') {
  if (Test-Path $archivo) { $datos = Get-Content $archivo -Raw | ConvertFrom-Json }
  else {
    $abc = 'abcdefghjkmnpqrstuvwxyz23456789'.ToCharArray()
    $bytes = New-Object byte[] 16; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
    $clave = -join ($bytes | ForEach-Object { $abc[$_ % $abc.Length] })
    $datos = [pscustomobject]@{ nombre = 'Panel-PC'; clave = $clave }
    $datos | ConvertTo-Json | Set-Content -Encoding utf8 $archivo
  }
  $cfg = $zona.GetCurrentAccessPointConfiguration()
  $cfg.Ssid = $datos.nombre
  $cfg.Passphrase = $datos.clave
  try { $cfg.Band = [Windows.Networking.NetworkOperators.TetheringWiFiBand]::TwoPointFourGigahertz } catch { }
  # ConfigureAccessPointAsync es una IAsyncAction (sin resultado): se espera con su propia sobrecarga de AsTask.
  $asTaskAccion = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and
    $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncAction' } | Select-Object -First 1
  $asTaskAccion.Invoke($null, @($zona.ConfigureAccessPointAsync($cfg))).Wait(-1) | Out-Null
  if ($zona.TetheringOperationalState -ne 'On') {
    $r = Esperar ($zona.StartTetheringAsync()) ([Windows.Networking.NetworkOperators.NetworkOperatorTetheringOperationResult])
    "Resultado: $($r.Status) $($r.AdditionalErrorMessage)"
  }
} elseif ($accion -eq 'apagar') {
  $r = Esperar ($zona.StopTetheringAsync()) ([Windows.Networking.NetworkOperators.NetworkOperatorTetheringOperationResult])
  "Resultado: $($r.Status)"
}
$c = $zona.GetCurrentAccessPointConfiguration()
"Estado: $($zona.TetheringOperationalState)  Red: $($c.Ssid)  Clientes: $($zona.ClientCount)/$($zona.MaxClientCount)"
