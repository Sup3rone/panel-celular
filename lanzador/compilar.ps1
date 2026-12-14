# Compila "Panel del celular.exe" (el lanzador con icono junto al reloj) a partir de Panel.cs.
# Usa el compilador de C# que ya viene con Windows (.NET Framework 4): no descarga nada.
# Tambien dibuja el icono (lanzador\panel.ico: el mismo tablero de cuatro mosaicos de la app).
#
#   powershell -ExecutionPolicy Bypass -File lanzador\compilar.ps1 [-AccesosDirectos]
#
# -AccesosDirectos: crea "Panel del celular" en el menu Inicio y en el Escritorio.
# Sin acentos a proposito: la consola de Windows no siempre los muestra bien.
param([switch]$AccesosDirectos)

$ErrorActionPreference = 'Stop'
$aqui = Split-Path -Parent $MyInvocation.MyCommand.Path
$raiz = Split-Path -Parent $aqui
$salida = Join-Path $raiz 'Panel del celular.exe'
$ico = Join-Path $aqui 'panel.ico'

# ---------- Icono ----------
Add-Type -AssemblyName System.Drawing
function New-Redondeado([single]$x, [single]$y, [single]$w, [single]$h, [single]$r) {
    $g = New-Object System.Drawing.Drawing2D.GraphicsPath
    $d = 2 * $r
    $g.AddArc($x, $y, $d, $d, 180, 90)
    $g.AddArc($x + $w - $d, $y, $d, $d, 270, 90)
    $g.AddArc($x + $w - $d, $y + $h - $d, $d, $d, 0, 90)
    $g.AddArc($x, $y + $h - $d, $d, $d, 90, 90)
    $g.CloseFigure()
    return $g
}
function Get-PngIcono([int]$lado) {
    $bmp = New-Object System.Drawing.Bitmap $lado, $lado
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = 'AntiAlias'
    $g.Clear([System.Drawing.Color]::Transparent)
    # Fondo oscuro redondeado y los cuatro mosaicos de android\...\ic_panel.xml (coordenadas 31..77).
    $fondo = New-Redondeado 0 0 ($lado - 0.01) ($lado - 0.01) ($lado * 0.22)
    $g.FillPath((New-Object System.Drawing.SolidBrush ([System.Drawing.ColorTranslator]::FromHtml('#10141A'))), $fondo)
    $escala = $lado / 60.0; $origen = 24.0
    $mosaicos = @(
        @(31, 34, 24, 14, '#4FC3F7'), @(59, 34, 18, 14, '#E6E6E6'),
        @(31, 52, 18, 22, '#E6E6E6'), @(53, 52, 24, 22, '#81C784'))
    foreach ($m in $mosaicos) {
        $p = New-Redondeado (($m[0] - $origen) * $escala) (($m[1] - $origen) * $escala) ($m[2] * $escala) ($m[3] * $escala) (3 * $escala)
        $g.FillPath((New-Object System.Drawing.SolidBrush ([System.Drawing.ColorTranslator]::FromHtml($m[4]))), $p)
    }
    $g.Dispose()
    $ms = New-Object System.IO.MemoryStream
    $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
    $bmp.Dispose()
    return , $ms.ToArray()
}
# Un .ico con las imagenes en PNG dentro (lo aceptan Windows Vista y posteriores).
$lados = @(16, 20, 24, 32, 48, 64, 256)
$imagenes = @(); foreach ($l in $lados) { $imagenes += , (Get-PngIcono $l) }
$fs = [System.IO.File]::Create($ico)
$w = New-Object System.IO.BinaryWriter $fs
$w.Write([uint16]0); $w.Write([uint16]1); $w.Write([uint16]$lados.Count)
$desplazamiento = 6 + 16 * $lados.Count
for ($i = 0; $i -lt $lados.Count; $i++) {
    $l = $lados[$i]; $b = if ($l -ge 256) { 0 } else { $l }
    $w.Write([byte]$b); $w.Write([byte]$b); $w.Write([byte]0); $w.Write([byte]0)
    $w.Write([uint16]1); $w.Write([uint16]32)
    $w.Write([uint32]$imagenes[$i].Length); $w.Write([uint32]$desplazamiento)
    $desplazamiento += $imagenes[$i].Length
}
foreach ($im in $imagenes) { $w.Write($im) }
$w.Dispose()

# ---------- Compilar ----------
$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path $csc)) { $csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319\csc.exe' }
if (-not (Test-Path $csc)) { Write-Host 'No encuentro el compilador de C# de .NET Framework 4.' -ForegroundColor Red; exit 1 }

# Si el lanzador esta abierto, Windows no deja reemplazar el .exe.
if (Get-Process -Name 'Panel del celular' -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $salida }) {
    Write-Host 'El panel esta abierto: cierralo (icono junto al reloj > Cerrar el panel) y vuelve a intentarlo.' -ForegroundColor Yellow
    exit 1
}

& $csc /nologo /target:winexe /optimize+ "/out:$salida" "/win32icon:$ico" `
    /r:System.Windows.Forms.dll /r:System.Drawing.dll (Join-Path $aqui 'Panel.cs')
if ($LASTEXITCODE -ne 0) { Write-Host 'No se pudo compilar el lanzador.' -ForegroundColor Red; exit 1 }
Write-Host "Listo: $salida" -ForegroundColor Green

# ---------- Accesos directos ----------
if ($AccesosDirectos) {
    $shell = New-Object -ComObject WScript.Shell
    $destinos = @(
        (Join-Path ([Environment]::GetFolderPath('Programs')) 'Panel del celular.lnk'),
        (Join-Path ([Environment]::GetFolderPath('Desktop')) 'Panel del celular.lnk'))
    foreach ($d in $destinos) {
        $lnk = $shell.CreateShortcut($d)
        $lnk.TargetPath = $salida
        $lnk.WorkingDirectory = $raiz
        $lnk.IconLocation = "$salida,0"
        $lnk.Description = 'Panel del celular'
        $lnk.Save()
        Write-Host "Acceso directo: $d"
    }
}
exit 0
