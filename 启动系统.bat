@echo off
setlocal
pushd "%~dp0" || exit /b 1
where node >nul 2>&1 || goto :missing
node -e "const [m,n]=process.versions.node.split('.').map(Number);process.exit(m===24&&n>=12?0:1)" || goto :missing
if not exist "node_modules\fastify\package.json" call npm.cmd ci --include=dev --no-fund --no-audit
if errorlevel 1 goto :failed
node scripts\check-web-build.mjs
if errorlevel 1 call npm.cmd run build
if errorlevel 1 goto :failed
if /i "%~1"=="--check" (
  node apps\server\src\index.ts --check
) else (
  node apps\server\src\index.ts --open
)
if errorlevel 1 goto :failed
popd
exit /b 0
:missing
echo Please install Node.js 24.12 or later in the 24.x series.
:failed
echo NetScope could not start. Check the messages above.
popd
if /i not "%~1"=="--check" pause
exit /b 1
