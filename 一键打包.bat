@echo off
rem One-click pack (repomix) -> repo\output\Web-Agent.md . All paths live in build\pack-md.mjs .
cd /d "%~dp0"
node build\pack-md.mjs
if errorlevel 1 goto fail
pause
exit /b 0
:fail
pause
exit /b 1
