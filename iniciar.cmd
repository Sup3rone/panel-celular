@echo off
title Panel del celular
cd /d "%~dp0"
set "NODE=node"
where node >nul 2>nul
if errorlevel 1 if exist "%ProgramFiles%\nodejs\node.exe" set "NODE=%ProgramFiles%\nodejs\node.exe"
if "%NODE%"=="node" (
  where node >nul 2>nul
  if errorlevel 1 (
    echo No encuentro Node.js. Ejecuta primero instalar.cmd
    pause
    exit /b 1
  )
)
rem La consola se queda minimizada en la barra de tareas: lo que se usa es la ventanita que el
rem panel abre solo (http://localhost:<puerto>/pc). Aqui queda el registro por si algo falla.
if not "%PANEL_MINIMIZADO%"=="1" (
  set "PANEL_MINIMIZADO=1"
  start "Panel del celular" /min "%ComSpec%" /c ""%~f0""
  exit /b
)
rem PANEL_LANZADOR=1: al guardar en /configurar (o con el boton Reiniciar panel) el panel sale
rem con el codigo 75 y aqui se vuelve a lanzar. PANEL_VENTANA=1: que abra la ventanita al arrancar.
set PANEL_LANZADOR=1
set PANEL_VENTANA=1
:bucle
"%NODE%" server.js
if %errorlevel%==75 (
  rem Reinicio: la ventanita que ya esta abierta se reconecta sola; no se abre otra.
  set PANEL_REINICIO=1
  goto bucle
)
rem 76 = Cerrar panel desde la ventanita; 77 = ya estaba abierto y solo se mostro la ventanita.
if %errorlevel%==76 exit /b
if %errorlevel%==77 exit /b
pause
