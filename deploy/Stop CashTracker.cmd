@echo off
rem Stops CashTracker. The window stays open on a failure, so that the message can be read.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0stop.ps1"
if errorlevel 1 pause
