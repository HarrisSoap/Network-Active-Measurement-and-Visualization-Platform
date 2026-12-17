@echo off
setlocal
pushd "%~dp0" || exit /b 1
node tests/single-host.mjs
set "result=%errorlevel%"
popd
if /i not "%~1"=="--no-pause" pause
exit /b %result%
