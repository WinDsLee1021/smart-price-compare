@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo 正在啟動 PriceRadar 比價雷達即時比價伺服器 (http://localhost:8765)...
start "" http://localhost:8765
python server.py
pause
