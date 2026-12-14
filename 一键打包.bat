@echo off
rem 一键把项目打成一份 Markdown（repomix），输出到 E:\Web-Agent\打包输出
rem 本文件存成 GBK + CRLF：cmd.exe 按控制台代码页读 .bat，存成 UTF-8 中文路径会变乱码。
setlocal
cd /d "%~dp0"

set "OUT=E:\Web-Agent\打包输出"
set "NAME=Web-Agent.md"
rem 排除：这个脚本自己、打包输出、运行时目录、许可证全文、二进制 exe。
rem 加 --no-default-patterns：repomix 默认跳过 build/，而 build/ 里就是打包脚本本身。
set "IGNORE=.git/**,node_modules/**,打包输出/**,*.bat,LICENSE,LICENSE-APACHE-2.0.txt,build/*.exe,build/*.blob,build/bundle.cjs,build/sea-config.json,build/.stage/**,build/payload.zip,build/icon/**,.tmp-*/**,.web-agent/**,*.log"

if not exist "%OUT%" mkdir "%OUT%"

echo 正在打包，第一次要下载 repomix，稍等……
call npx --yes repomix@latest . --style markdown --no-default-patterns --ignore "%IGNORE%" --output "%OUT%\%NAME%"
if errorlevel 1 goto fail

echo.
echo 完成：%OUT%\%NAME%
pause
exit /b 0

:fail
echo.
echo 打包失败，看上面的报错。
pause
exit /b 1
