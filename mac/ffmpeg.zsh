#!/bin/zsh
# Build the ffmpeg and ffprobe that go into cut0.app, from FFmpeg's own source.
# Usage: zsh mac/ffmpeg.zsh [<folder with the source archive>]    default: mac/vendor
# The archive is the one mac/vendor.sums names, checked against it. Nothing is fetched. What is made goes
# into <folder>/ffmpeg, with the licence, the build line and a list of checksums that mac/build.zsh checks.
# JOBS=<n> in front of it builds with that many at a time; without it, with one for each core.
#
# The build is under the LGPL, version 2.1 or later: no --enable-gpl and no --enable-nonfree, so nothing
# of x264, x265 or FFmpeg's own GPL filters is in it. Pictures are encoded by the Mac (VideoToolbox), sound
# by FFmpeg's own AAC. Every decoder, reader and filter that comes with FFmpeg stays in, since nobody
# knows which camera a person has; nothing that reaches the network does, and no program of this Mac's
# is linked, only what is part of macOS.
set -eu
# Only what comes with macOS and Apple's developer tools takes part.
export PATH=/usr/bin:/bin:/usr/sbin:/sbin
HERE=${0:A:h}; V=${${1:-$HERE/vendor}:A}
read SUM NAME < <(grep '  ffmpeg-' $HERE/vendor.sums)
[[ -f $V/$NAME ]] || { print -u2 "$V/$NAME is missing: get it from https://ffmpeg.org/releases/$NAME and put it there."; exit 2; }
print "$SUM  $V/$NAME" | shasum -a 256 -c - >/dev/null 2>&1 || { print -u2 "$V/$NAME is not the file mac/vendor.sums names: its checksum is another one. Nothing was built."; exit 2; }
[[ -e $V/ffmpeg ]] && { print -u2 "$V/ffmpeg is there already: move it away first."; exit 2; }
# The prefix is a folder that is nowhere, and stands in the program: built again, the same file comes out.
FLAGS=(
  --prefix=/nowhere
  --arch=arm64 --target-os=darwin --cc=clang
  --extra-cflags=-mmacosx-version-min=26.0 --extra-ldflags=-mmacosx-version-min=26.0
  --disable-autodetect --enable-videotoolbox --enable-audiotoolbox --enable-zlib --enable-bzlib
  --disable-network --disable-indevs --enable-indev=lavfi --disable-outdevs
  --disable-ffplay --disable-doc --disable-debug --enable-static --disable-shared
)
W=$(mktemp -d ${TMPDIR:-/tmp}/cut0-ffmpeg.XXXXXX)
trap 'rm -rf $W' EXIT
mkdir $W/source $W/out
tar -xf $V/$NAME -C $W/source --strip-components 1
cd $W/source
./configure $FLAGS
make -j${JOBS:-$(sysctl -n hw.ncpu)} ffmpeg ffprobe
cp ffmpeg ffprobe $W/out/
cp COPYING.LGPLv2.1 LICENSE.md $W/out/
{
  print "The ffmpeg and ffprobe in cut0.app are FFmpeg under the GNU Lesser General Public License, version 2.1 or later."
  print "Source: https://ffmpeg.org/releases/$NAME"
  print "SHA-256: $SUM"
  print "Built with: ./configure $FLAGS"
  print "The steps: mac/ffmpeg.zsh in cut0's source."
  # FFmpeg's LICENSE.md asks for this sentence where the programs are given out without their source.
  print "This software is based in part on the work of the Independent JPEG Group."
} > $W/out/SOURCE.txt
for f in ffmpeg ffprobe; do zsh $HERE/fit.zsh $W/out/$f; done
if $W/out/ffmpeg -hide_banner -buildconf | grep -qE -- '--enable-(gpl|nonfree)'; then print -u2 "This ffmpeg is built with parts under another licence. Nothing was kept."; exit 1; fi
mkdir $V/ffmpeg.part
cp $W/out/{ffmpeg,ffprobe,COPYING.LGPLv2.1,LICENSE.md,SOURCE.txt} $V/ffmpeg.part/
(cd $V/ffmpeg.part && shasum -a 256 ffmpeg ffprobe COPYING.LGPLv2.1 LICENSE.md SOURCE.txt > SUMS)
mv $V/ffmpeg.part $V/ffmpeg
print "$V/ffmpeg"
