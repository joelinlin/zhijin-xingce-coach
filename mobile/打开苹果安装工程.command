#!/bin/zsh
set -eu
TASK_DIR="${0:A:h}"
if ! /usr/bin/xcodebuild -version >/dev/null 2>&1; then
  print '当前尚未配置完整 Xcode。请先安装 Xcode 26+ 并打开完成初始化，再运行本文件。'
  print '本包是安装工程，尚未签名，不能直接在 iPad 的文件应用里安装。'
  read 'REPLY?按回车退出。'
  exit 1
fi
open "$TASK_DIR/ios/App/App.xcodeproj"
