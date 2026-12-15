@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

set PORT=4173
set URL=http://127.0.0.1:%PORT%/

REM 启动本地服务（最小化窗口运行；内置 node.exe，无需安装 Node）
start /min "" "%~dp0node.exe" "%~dp0serve.mjs" "%~dp0dist" %PORT%
timeout /t 2 >nul

REM 优先用 Chrome / Edge 的 --app 无边框专属窗口
set "CHROME="
if exist "%ProgramFiles%\Google\Chrome\Application\chrome.exe" set "CHROME=%ProgramFiles%\Google\Chrome\Application\chrome.exe"
if not defined CHROME if exist "%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe" set "CHROME=%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe"
if not defined CHROME if exist "%LOCALAPPDATA%\Google\Chrome\Application\chrome.exe" set "CHROME=%LOCALAPPDATA%\Google\Chrome\Application\chrome.exe"

set "EDGE="
if exist "%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe" set "EDGE=%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe"
if not defined EDGE if exist "%ProgramFiles%\Microsoft\Edge\Application\msedge.exe" set "EDGE=%ProgramFiles%\Microsoft\Edge\Application\msedge.exe"

if defined CHROME (
  start "" "%CHROME%" --app=%URL% --new-window
  goto :opened
)
if defined EDGE (
  start "" "%EDGE%" --app=%URL% --new-window
  goto :opened
)
start "" %URL%

:opened
echo.
echo ==========================================================
echo   工程项目中台 已启动（本地离线运行，数据存本机浏览器）
echo   本地地址: %URL%
echo   关闭此黑窗口将停止服务；或在文件管理器双击 stop.bat
echo ==========================================================
pause >nul
taskkill /f /im node.exe >nul 2>&1
