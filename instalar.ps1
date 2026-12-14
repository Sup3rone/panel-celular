# Instalador del panel del celular (lo llama instalar.cmd).
# Revisa e instala con winget lo que hace falta: Node.js LTS y adb (Android Platform Tools).
# ffmpeg es opcional (solo para ver en el celular el video flotante de la PC y pasar videos de VLC).
# Sin acentos a proposito: la consola de Windows no siempre los muestra bien.

$ErrorActionPreference = 'Continue'

function Test-Comando([string]$nombre) {
    return [bool](Get-Command $nombre -ErrorAction SilentlyContinue)
}

# Busca un .exe dentro de los paquetes que winget instala por usuario.
function Find-EnWinget([string]$prefijo, [string]$exe) {
    $base = Join-Path $env:LOCALAPPDATA 'Microsoft\WinGet\Packages'
    if (-not (Test-Path $base)) { return $null }
    $carpetas = Get-ChildItem -Path $base -Directory -Filter "$prefijo*" -ErrorAction SilentlyContinue
    foreach ($c in $carpetas) {
        $hallado = Get-ChildItem -Path $c.FullName -Recurse -Filter $exe -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($hallado) { return $hallado.FullName }
    }
    return $null
}

function Install-ConWinget([string]$id) {
    Write-Host "   Instalando $id con winget (puede tardar unos minutos)..."
    & winget install -e --id $id --source winget --accept-package-agreements --accept-source-agreements
    return ($LASTEXITCODE -eq 0)
}

Write-Host ''
Write-Host '=== Panel del celular: instalacion ===' -ForegroundColor Cyan
Write-Host ''

$hayWinget = Test-Comando 'winget'
if (-not $hayWinget) {
    Write-Host 'No encuentro winget (el instalador de aplicaciones de Windows).' -ForegroundColor Yellow
    Write-Host 'Abre Microsoft Store, busca "Instalador de aplicacion" (App Installer), actualizalo y vuelve a ejecutar instalar.cmd.'
    Write-Host 'Si prefieres hacerlo a mano: instala Node.js LTS desde https://nodejs.org y las Platform Tools de Android'
    Write-Host 'desde https://developer.android.com/tools/releases/platform-tools (y agrega su carpeta al PATH).'
    Write-Host ''
}

$falta = $false

# ---------- 1. Node.js ----------
Write-Host '1) Node.js'
$node = $null
if (Test-Comando 'node') { $node = (Get-Command node).Source }
elseif (Test-Path (Join-Path $env:ProgramFiles 'nodejs\node.exe')) { $node = Join-Path $env:ProgramFiles 'nodejs\node.exe' }
if ($node) {
    $version = (& $node --version) -replace '^v', ''
    $mayor = [int]($version.Split('.')[0])
    if ($mayor -ge 20) { Write-Host "   Listo: Node.js $version" -ForegroundColor Green }
    else {
        Write-Host "   Tienes Node.js $version y el panel necesita la version 20 o mas nueva." -ForegroundColor Yellow
        if ($hayWinget) { if (-not (Install-ConWinget 'OpenJS.NodeJS.LTS')) { $falta = $true } } else { $falta = $true }
    }
} elseif ($hayWinget) {
    if (Install-ConWinget 'OpenJS.NodeJS.LTS') { Write-Host '   Listo: Node.js instalado.' -ForegroundColor Green }
    else { Write-Host '   No se pudo instalar Node.js. Instalalo desde https://nodejs.org (version LTS).' -ForegroundColor Red; $falta = $true }
} else { $falta = $true }

# ---------- 2. adb ----------
Write-Host ''
Write-Host '2) adb (Android Platform Tools): conecta el celular por el cable USB'
$adb = $null
if (Test-Comando 'adb') { $adb = (Get-Command adb).Source } else { $adb = Find-EnWinget 'Google.PlatformTools' 'adb.exe' }
if ($adb) { Write-Host "   Listo: $adb" -ForegroundColor Green }
elseif ($hayWinget) {
    if (Install-ConWinget 'Google.PlatformTools') { Write-Host '   Listo: adb instalado.' -ForegroundColor Green }
    else { Write-Host '   No se pudo instalar adb. Prueba a mano:  winget install Google.PlatformTools --source winget' -ForegroundColor Red; $falta = $true }
} else { $falta = $true }

# ---------- 3. ffmpeg (opcional) ----------
Write-Host ''
Write-Host '3) ffmpeg (opcional): solo para ver en el celular el video flotante de la PC y los videos de VLC'
$ffmpeg = $null
if (Test-Comando 'ffmpeg') { $ffmpeg = (Get-Command ffmpeg).Source } else { $ffmpeg = Find-EnWinget 'Gyan.FFmpeg' 'ffmpeg.exe' }
if ($ffmpeg) { Write-Host "   Listo: $ffmpeg" -ForegroundColor Green }
elseif ($hayWinget) {
    $r = Read-Host '   No esta instalado. Lo instalo? (pesa unos 200 MB)  [s/N]'
    if ($r -match '^[sSyY]') {
        if (Install-ConWinget 'Gyan.FFmpeg') { Write-Host '   Listo: ffmpeg instalado.' -ForegroundColor Green }
        else { Write-Host '   No se pudo instalar ffmpeg. El panel funciona igual sin el.' -ForegroundColor Yellow }
    } else { Write-Host '   Sin ffmpeg: todo lo demas funciona igual. Puedes instalarlo despues volviendo a ejecutar instalar.cmd.' }
} else { Write-Host '   Sin ffmpeg: todo lo demas funciona igual.' }

Write-Host ''
if ($falta) {
    Write-Host 'Falto algo de lo de arriba (en rojo o amarillo). Arreglalo y vuelve a ejecutar instalar.cmd.' -ForegroundColor Yellow
    exit 1
}
# ---------- 4. El programa "Panel del celular" (sin consola, con icono junto al reloj) ----------
Write-Host ''
Write-Host '4) Programa "Panel del celular": abre el panel sin consola y deja un icono junto al reloj'
$lanzador = Join-Path $PSScriptRoot 'Panel del celular.exe'
& powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'lanzador\compilar.ps1') -AccesosDirectos
if ($LASTEXITCODE -eq 0) {
    Write-Host '   Listo: acceso directo "Panel del celular" en el menu Inicio y en el Escritorio.' -ForegroundColor Green
    $r = Read-Host '   Arrancar el panel al encender la PC (sin abrir la ventanita)?  [S/n]'
    $run = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
    if ($r -notmatch '^[nN]') {
        Set-ItemProperty -Path $run -Name 'PanelDelCelular' -Value "`"$lanzador`" /inicio"
        Write-Host '   Listo. Se quita en el menu del icono (Arrancar con Windows) o en Administrador de tareas > Aplicaciones de arranque.'
    } else {
        Remove-ItemProperty -Path $run -Name 'PanelDelCelular' -ErrorAction SilentlyContinue
        Write-Host '   No arranca con Windows. Se puede activar despues en el menu del icono.'
    }
} else {
    Write-Host '   No se pudo crear el programa. El panel funciona igual con iniciar.cmd (con consola).' -ForegroundColor Yellow
    $lanzador = $null
}

Write-Host ''
Write-Host 'Todo listo.' -ForegroundColor Green
Write-Host 'Ahora:'
Write-Host '  1. Activa la Depuracion USB en el celular (los pasos estan en LEEME.md).'
if ($lanzador) {
    Write-Host '  2. Abre "Panel del celular" (menu Inicio o Escritorio). La primera vez se abre una pagina en el navegador para configurar el panel.'
} else {
    Write-Host '  2. Haz doble clic en iniciar.cmd. La primera vez se abre una pagina en el navegador para configurar el panel.'
}
Write-Host '  3. Conecta el celular por USB y acepta el aviso "Permitir depuracion USB".'
exit 0
