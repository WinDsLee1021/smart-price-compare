@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo 正在啟動 PriceRadar 比價雷達即時比價伺服器 (http://127.0.0.1:8765)...
start "" /b cmd /c "timeout /t 2 /nobreak >nul && start "" http://127.0.0.1:8765"
python server.py
pause
