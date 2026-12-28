@echo off
setlocal
set "ROOT=%~dp0"
if "%ROOT:~-1%"=="\" set "ROOT=%ROOT:~0,-1%"
cd /d "%ROOT%"

if not exist "apps\web\dist\index.html" (
  echo [Deskalendar] Building web bundle...
  call pnpm.cmd --filter @deskalendar/web build
  if errorlevel 1 (
    echo [Deskalendar] Build failed.
    pause
    exit /b 1
  )
)

if exist "apps\desktop-win\DeskalendarWidget.new.exe" (
  taskkill /IM DeskalendarWidget.exe /F >nul 2>&1
  timeout /t 1 /nobreak >nul
  move /Y "apps\desktop-win\DeskalendarWidget.new.exe" "apps\desktop-win\DeskalendarWidget.exe" >nul
)

if not exist "apps\desktop-win\DeskalendarWidget.exe" (
  echo [Deskalendar] Compiling Windows desktop shell...
  "C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /target:winexe /optimize+ /out:"apps\desktop-win\DeskalendarWidget.exe" /r:System.Windows.Forms.dll /r:System.Drawing.dll "apps\desktop-win\DeskalendarWidget.cs"
  if errorlevel 1 (
    echo [Deskalendar] Compile failed.
    pause
    exit /b 1
  )
)

start "" "apps\desktop-win\DeskalendarWidget.exe" "%ROOT%" "http://localhost:5178/?desktop=1"
