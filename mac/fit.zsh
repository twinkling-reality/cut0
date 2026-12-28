#!/bin/zsh
# Whether a program can go into the app: it runs on Apple silicon, and needs nothing that is not part of
# macOS (a library of Homebrew's is on this Mac and on no other). Usage: zsh mac/fit.zsh <program>
set -eu
F=${1:?program}
lipo -archs $F 2>/dev/null | grep -qw arm64 || { print -u2 "$F does not run on Apple silicon."; exit 1; }
OTHER=$(otool -L $F | tail -n +2 | awk '{print $1}' | grep -vE '^(/usr/lib/|/System/Library/)' || true)
[[ -z $OTHER ]] || { print -u2 "$F needs a library that is not part of macOS: ${OTHER//$'\n'/, }"; exit 1; }
