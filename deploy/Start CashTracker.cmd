@echo off
rem Starts CashTracker and opens it in the browser. The window closes once the app is up and
rem stays open on a failure, so that the message can be read.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0start.ps1"
if errorlevel 1 pause
