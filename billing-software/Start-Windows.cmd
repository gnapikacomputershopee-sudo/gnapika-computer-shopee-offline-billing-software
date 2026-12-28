@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>&1
if errorlevel 1 (
    echo Install Node.js 24 or later to run a local build.
    echo For the hosted app, open its /terminal page in Microsoft Edge or Chrome.
    pause
    exit /b 1
)
if not exist .env.local if not defined NEXT_PUBLIC_SUPABASE_URL (
    echo Configure Supabase using .env.example and the setup instructions in README.md.
    pause
    exit /b 1
)
if not exist .next\BUILD_ID (
    echo Build the app first using the setup instructions in README.md.
    pause
    exit /b 1
)
node scripts\start_windows.mjs
if errorlevel 1 pause
