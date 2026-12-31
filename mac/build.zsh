#!/bin/zsh
# Build cut0.app from this folder, for Macs with Apple silicon.
# Usage: zsh mac/build.zsh <folder to put it in> [--sign <identity>] [--example <folder of clips>]
#                          [--vendor <folder>] [--this-mac] [--check]
# It fetches nothing. Node.js and FFmpeg come from mac/vendor (another folder: --vendor): Node.js is the
# archive mac/vendor.sums names, FFmpeg what mac/ffmpeg.zsh made of the archive named there. Each is
# checked against its checksum, and the app uses them before any other on the Mac it runs on.
#   --sign <identity>  a Developer ID certificate, by its name in the keychain. Without it the app is signed
#                      for this Mac alone.
#   --this-mac         leave both out: the app then uses the ones of the Mac it runs on. For trying it here,
#                      never for giving it to anybody.
#   --check            a build that mac/check.mjs drives, with a name and a web store of its own.
set -eu
HERE=${0:A:h}; ROOT=${HERE:h}
OUT=${1:?folder to put the app in}; mkdir -p $OUT; OUT=${OUT:A}
FLAGS=(); EXAMPLE=; SIGN=-; V=$HERE/vendor; OWN=1; CHECK=
shift
while (( $# )); do
  case $1 in
    --check) FLAGS=(-D CHECK); CHECK=1 ;;
    --example) EXAMPLE=${2:?folder of clips}; shift ;;
    --sign) SIGN=${2:?name of the certificate}; shift ;;
    --vendor) V=${2:?folder}; V=${V:A}; shift ;;
    --this-mac) OWN= ;;
    *) print -u2 "no such option: $1"; exit 2 ;;
  esac
  shift
done
[[ -z $OWN && $SIGN != - ]] && { print -u2 "An app without its own Node.js and FFmpeg is not one to sign for others."; exit 2; }
APP=$OUT/cut0.app
if [[ -e $APP ]]; then print -u2 "$APP is there already: move it away first"; exit 2; fi
read NODE_SUM NODE < <(grep '  node-' $HERE/vendor.sums)
if [[ -n $OWN ]]; then
  [[ -f $V/$NODE ]] || { print -u2 "$V/$NODE is missing: get it from https://nodejs.org/dist/${${NODE#node-}%%-*}/$NODE and put it there."; exit 2; }
  print "$NODE_SUM  $V/$NODE" | shasum -a 256 -c - >/dev/null 2>&1 || { print -u2 "$V/$NODE is not the file mac/vendor.sums names: its checksum is another one."; exit 2; }
  [[ -f $V/ffmpeg/SUMS ]] || { print -u2 "$V/ffmpeg is missing: zsh mac/ffmpeg.zsh makes it."; exit 2; }
  (cd $V/ffmpeg && shasum -a 256 -c SUMS) >/dev/null 2>&1 || { print -u2 "What is in $V/ffmpeg is not what mac/ffmpeg.zsh made: a checksum is another one."; exit 2; }
fi
R=$APP/Contents/Resources
mkdir -p $APP/Contents/MacOS $R/engine $R/tools $R/licences
cp $HERE/Info.plist $APP/Contents/Info.plist
# A build for checking takes no address of cut0's on the Mac it runs on.
[[ -n $CHECK ]] && plutil -replace CFBundleIdentifier -string dev.cut0.check $APP/Contents/Info.plist && plutil -remove CFBundleURLTypes $APP/Contents/Info.plist
cp $HERE/cut0.icns $R/cut0.icns
cp $HERE/menu-sign.svg $HERE/Credits.html $R/
for d in bin src native package.json LICENSE THIRD_PARTY_NOTICES.md docs skills tools; do cp -R $ROOT/$d $R/engine/; done
find $R/engine -name '__pycache__' -prune -exec rm -rf {} + -o -name '.DS_Store' -delete
mkdir $R/engine/mac
cp $HERE/{keeper,place,back,with-app}.mjs $R/engine/mac/
[[ -n $EXAMPLE ]] && cp -R $EXAMPLE $R/example
if [[ -n $OWN ]]; then
  tar -xzf $V/$NODE -C $R/tools --strip-components 2 ${NODE%.tar.gz}/bin/node
  tar -xzf $V/$NODE -C $R/licences --strip-components 1 ${NODE%.tar.gz}/LICENSE
  mv $R/licences/LICENSE $R/licences/node.txt
  cp $V/ffmpeg/ffmpeg $V/ffmpeg/ffprobe $R/tools/
  cp $V/ffmpeg/COPYING.LGPLv2.1 $R/licences/ffmpeg.txt
  cp $V/ffmpeg/LICENSE.md $R/licences/ffmpeg-parts.txt
  cp $V/ffmpeg/SOURCE.txt $R/licences/ffmpeg-source.txt
  for f in node ffmpeg ffprobe; do zsh $HERE/fit.zsh $R/tools/$f; done
fi
# The programs cut0 builds on a Mac with developer tools, under the names it looks for (mac/keeper.mjs).
tag() { shasum -a 256 $1 | cut -c1-12 }
READER=$R/tools/cut0-extract-$(tag $ROOT/native/cut0-extract.swift)
VOICE=$R/tools/cut0-voice-$(tag $ROOT/native/cut0-voice.swift)
LISTEN=$R/tools/cut0-listen-$(tag $ROOT/tools/listen/cut0-listen.swift)
# Side by side. A build for this Mac alone keeps each by its source, its flags and its compiler, in mac/.built, and makes
# only what changed; one for others is made whole.
KEEP=$HERE/.built; [[ -z $OWN ]] && mkdir -p $KEEP
made() { # <source> <where to> <flags>
  local from=$1 to=$2; shift 2
  if [[ -n $OWN ]]; then swiftc -O $@ $from -o $to; return; fi
  local k=$KEEP/$( (cat $from; print -r -- $@; swiftc --version 2>/dev/null) | shasum -a 256 | cut -c1-24)
  [[ -f $k ]] || { swiftc -O $@ $from -o $k.$$ && mv $k.$$ $k } || return 1
  cp $k $to
}
P=()
made $ROOT/native/cut0-extract.swift $READER -target arm64-apple-macos26.0 & P+=($!)
made $ROOT/native/cut0-voice.swift $VOICE -target arm64-apple-macos26.0 & P+=($!)
made $ROOT/tools/listen/cut0-listen.swift $LISTEN -target arm64-apple-macos13.0 & P+=($!)
made $HERE/App.swift $APP/Contents/MacOS/cut0 -target arm64-apple-macos26.0 $FLAGS & P+=($!)
for p in $P; do wait $p || { print -u2 "A program of the app could not be built."; exit 1; }; done
# What is inside is signed first, the app last: its signature covers theirs.
S=(codesign --force --options runtime --sign $SIGN)
[[ $SIGN != - ]] && S+=(--timestamp)
[[ -n $OWN ]] && $S --entitlements $HERE/node.entitlements $R/tools/node && $S $R/tools/ffmpeg $R/tools/ffprobe
$S $READER $VOICE $LISTEN
$S $APP
codesign --verify --deep --strict $APP
[[ -z $OWN ]] && print -u2 "This app has no Node.js and no FFmpeg of its own: it is for this Mac only."
print "$APP"
