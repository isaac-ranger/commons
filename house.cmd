@echo off
rem Your house: start it, add someone, bring an agent in, stop it. The program is tools\house.ts; ".\house help" says what it does.
where bun >nul 2>nul || (echo house: this needs Bun 1.4 or later, and it isn't installed. Install it with: powershell -c "irm bun.sh/install.ps1 | iex"   then open a new terminal and run .\house again. 1>&2 & exit /b 2)
bun "%~dp0tools\house.ts" %*
