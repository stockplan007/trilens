@echo off
title Trilens - schedule the Technical publish
cd /d "%~dp0"
rem Runs PUBLISH.bat Tue-Sat at 08:30 (after the 07:00 US scan) and Mon-Fri at 20:30
rem (after the 19:00 India scan), on this PC's clock. Check it is on Singapore time.
schtasks /Create /TN "Trilens_Publish_AM" /SC WEEKLY /D TUE,WED,THU,FRI,SAT /ST 08:30 /TR "\"%~dp0PUBLISH.bat\" /quiet" /F
schtasks /Create /TN "Trilens_Publish_PM" /SC WEEKLY /D MON,TUE,WED,THU,FRI /ST 20:30 /TR "\"%~dp0PUBLISH.bat\" /quiet" /F
echo.
echo Done. To remove them later:  schtasks /Delete /TN Trilens_Publish_AM /F  and  schtasks /Delete /TN Trilens_Publish_PM /F
pause
