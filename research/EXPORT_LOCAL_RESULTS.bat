@echo off
setlocal
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -Command "$ErrorActionPreference='Stop'; $dirs=Get-ChildItem -Path 'runs' -Directory -Filter 'exploratory-local-*'; if(-not $dirs){throw 'No local run outputs found'}; $paths=@($dirs.FullName)+@(Get-ChildItem 'config/local-study-*.json' -ErrorAction SilentlyContinue | ForEach-Object FullName)+@(Get-ChildItem 'runs/LOCAL_DEVELOPMENT_SUMMARY.*' -ErrorAction SilentlyContinue | ForEach-Object FullName); Compress-Archive -Path $paths -DestinationPath 'LOCAL_RESULTS_TO_SHARE.zip' -Force; Write-Host 'Created LOCAL_RESULTS_TO_SHARE.zip'"
if errorlevel 1 exit /b 1
