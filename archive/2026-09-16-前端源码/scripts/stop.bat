@echo off
chcp 65001 >nul
taskkill /f /im node.exe >nul 2>&1
echo 已请求停止本地服务（工程项目中台）。
echo 若仍无法停止，请在任务管理器结束 node.exe 进程。
pause
