@echo off
title Dotto
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo Dotto needs Node.js. The download page will open now.
  echo Install the LTS version, then start this file again.
  start "" https://nodejs.org
  pause
  exit /b 1
)

node -e "const [a,b]=process.versions.node.split('.').map(Number);process.exit(a>22||(a===22&&b>=12)?0:1)"
if errorlevel 1 (
  echo Your Node.js is too old. Install the LTS version from https://nodejs.org
  pause
  exit /b 1
)

rem Already running in another window? Then only open the page.
node -e "process.exitCode=1;fetch('http://localhost:5173/').then(r=>r.text()).then(t=>{if(t.includes('<title>Dotto'))process.exitCode=0}).catch(()=>{})"
if not errorlevel 1 (
  start "" http://localhost:5173/
  exit /b 0
)

rem Download the parts on the first start, and again when a new version needs more.
node -e "const f=require('fs'),p=JSON.parse(f.readFileSync('package.json'));process.exit(Object.keys({...p.dependencies,...p.devDependencies}).every(n=>f.existsSync('node_modules/'+n+'/package.json'))?0:1)"
if errorlevel 1 (
  echo Downloading the parts Dotto needs. This can take a few minutes.
  call npm install
  if errorlevel 1 (
    echo The download did not work. Check the internet connection and try again.
    pause
    exit /b 1
  )
)

echo.
echo Dotto opens in your browser. Keep this window open while you use it.
echo.
call npm run dev -- --open
pause
