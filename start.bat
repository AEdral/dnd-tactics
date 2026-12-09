@echo off
title Behold
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js 18+ is required: https://nodejs.org & pause & exit /b 1)
rem First run: a "Behold" shortcut with the Behold icon on the desktop and in the Start menu
powershell -NoProfile -ExecutionPolicy Bypass -Command "$s=New-Object -ComObject WScript.Shell; foreach($d in @([Environment]::GetFolderPath('Desktop'),[Environment]::GetFolderPath('Programs'))){ $p=Join-Path $d 'Behold.lnk'; if(-not (Test-Path $p)){ $l=$s.CreateShortcut($p); $l.TargetPath='%~f0'; $l.WorkingDirectory='%~dp0'; $l.IconLocation='%~dp0public\behold.ico,0'; $l.Description='Behold - tactical D&D 5e'; $l.Save() } }" >nul 2>nul
start "" http://localhost:3000
node server.js
pause
