@echo off
REM Halcyon - builds a single portable Windows .exe into release\ (needs Node.js 22+)
cd /d "%~dp0"
node scripts\prelaunch.mjs || goto :error
call npx electron-builder --win portable --x64 --publish never || goto :error
echo.
echo Done. The portable game is in the release folder:
dir /b release\*.exe
goto :eof
:error
echo.
echo Build failed - see the messages above.
pause
