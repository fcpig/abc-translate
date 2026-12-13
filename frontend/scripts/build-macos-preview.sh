#!/usr/bin/env bash
set -euo pipefail

if [[ $(uname -s) != Darwin || $(uname -m) != arm64 ]]; then
  echo "Run this build on an Apple Silicon Mac." >&2
  exit 1
fi

cd "$(dirname "${BASH_SOURCE[0]}")/../.."
repo_root=$PWD
target=aarch64-apple-darwin
target_dir="$repo_root/target"
sidecars="$repo_root/frontend/src-tauri/binaries"
work_dir=$(mktemp -d)
trap 'rm -rf "$work_dir"' EXIT
mkdir -p "$sidecars"

export CARGO_TARGET_DIR="$target_dir"
export MACOSX_DEPLOYMENT_TARGET=15.5
export CARGO_TARGET_AARCH64_APPLE_DARWIN_RUSTFLAGS="-C link-arg=-Wl,-rpath,@executable_path/../Frameworks"

download() {
  local url=$1 sha256=$2 file=$3
  curl --fail --location --retry 3 --output "$file" "$url"
  printf '%s  %s\n' "$sha256" "$file" | shasum -a 256 --check
}

# Build a static encoder so MP3 export works without a Homebrew runtime.
lame_archive="$work_dir/lame-3.100.tar.gz"
download "https://deb.debian.org/debian/pool/main/l/lame/lame_3.100.orig.tar.gz" \
  ddfe36cab873794038ae2c1210557ad34857a4b6bdc515785d1da9e175b1da1e "$lame_archive"
tar -xf "$lame_archive" -C "$work_dir"
(
  cd "$work_dir/lame-3.100"
  CFLAGS="-O2 -std=gnu11" ./configure --build=aarch64-apple-darwin --prefix="$work_dir/lame" \
    --disable-shared --enable-static --disable-frontend --disable-decoder
  make -j "$(sysctl -n hw.ncpu)"
  make install
)

ffmpeg_version=8.0.1
ffmpeg_archive="$work_dir/ffmpeg-$ffmpeg_version.tar.xz"
download "https://ffmpeg.org/releases/ffmpeg-$ffmpeg_version.tar.xz" \
  05ee0b03119b45c0bdb4df654b96802e909e0a752f72e4fe3794f487229e5a41 "$ffmpeg_archive"
tar -xf "$ffmpeg_archive" -C "$work_dir"
(
  cd "$work_dir/ffmpeg-$ffmpeg_version"
  ./configure --disable-autodetect --disable-debug --disable-doc --disable-ffplay \
    --disable-ffprobe --disable-network --disable-shared --enable-static \
    --enable-libmp3lame --extra-cflags="-I$work_dir/lame/include" --extra-ldflags="-L$work_dir/lame/lib"
  make -j "$(sysctl -n hw.ncpu)" ffmpeg
  install -m 755 ffmpeg "$sidecars/ffmpeg-$target"
)

# Keep the helper outside the app output directory. Tauri replaces existing sidecars.
cargo build --locked --release --target "$target" --target-dir "$work_dir/helper" -p llama-helper
install -m 755 "$work_dir/helper/$target/release/llama-helper" "$sidecars/llama-helper-$target"

# Both Rust bindings link to the same versioned ONNX Runtime in this build.
sherpa_version=1.13.4
sherpa_archive="sherpa-onnx-v$sherpa_version-osx-arm64-shared-lib"
download "https://github.com/k2-fsa/sherpa-onnx/releases/download/v$sherpa_version/$sherpa_archive.tar.bz2" \
  995d38d323eef0bfbfe7432dcceffda91bbd95525a15fa64fed517ed368378b9 "$work_dir/$sherpa_archive.tar.bz2"
tar -xf "$work_dir/$sherpa_archive.tar.bz2" -C "$work_dir"
export SHERPA_ONNX_LIB_DIR="$work_dir/$sherpa_archive/lib"
export ORT_LIB_LOCATION="$SHERPA_ONNX_LIB_DIR"
export ORT_PREFER_DYNAMIC_LINK=1

(
  cd frontend
  pnpm tauri build --ci --target "$target" --bundles app --no-sign -- --locked
)

app="$target_dir/$target/release/bundle/macos/ABC Translate.app"
frameworks="$app/Contents/Frameworks"
macos="$app/Contents/MacOS"
info="$app/Contents/Info.plist"
main="$macos/$(/usr/libexec/PlistBuddy -c 'Print CFBundleExecutable' "$info")"
mkdir -p "$frameworks"
for library in libsherpa-onnx-c-api.dylib libonnxruntime.1.27.0.dylib; do
  install -m 755 "$SHERPA_ONNX_LIB_DIR/$library" "$frameworks/$library"
  codesign --force --sign - "$frameworks/$library"
done
codesign --force --sign - "$macos/ffmpeg" "$macos/llama-helper"
codesign --force --sign - --entitlements frontend/src-tauri/entitlements.plist "$app"
codesign --verify --deep --strict --verbose=2 "$app"

# Check the installed layout and run the exact bundled programs.
for binary in "$main" "$macos/ffmpeg" "$macos/llama-helper" "$frameworks/"*.dylib; do
  [[ $(lipo -archs "$binary") == arm64 ]]
  otool -L "$binary" > "$work_dir/dependencies.txt"
  cat "$work_dir/dependencies.txt"
  if ! awk '
    NR > 1 && $1 ~ /^\// && $1 !~ /^\/(usr\/lib|System\/Library)\// { exit 1 }
  ' "$work_dir/dependencies.txt"; then
    echo "Unexpected external library dependency in $binary" >&2
    exit 1
  fi
done
otool -l "$main" > "$work_dir/app-load-commands.txt"
grep -Fq 'path @executable_path/../Frameworks ' "$work_dir/app-load-commands.txt"
otool -L "$main" > "$work_dir/app-libraries.txt"
grep -Fq '@rpath/libsherpa-onnx-c-api.dylib' "$work_dir/app-libraries.txt"
grep -Fq '@rpath/libonnxruntime.1.27.0.dylib' "$work_dir/app-libraries.txt"
[[ $(/usr/libexec/PlistBuddy -c 'Print LSMinimumSystemVersion' "$info") == "$MACOSX_DEPLOYMENT_TARGET" ]]
/usr/libexec/PlistBuddy -c 'Print NSMicrophoneUsageDescription' "$info"
/usr/libexec/PlistBuddy -c 'Print NSAudioCaptureUsageDescription' "$info"

"$macos/ffmpeg" -hide_banner -loglevel error -i frontend/src-tauri/example_audio.wav \
  -t 1 -c:a aac -aac_coder fast "$work_dir/sample.m4a"
"$macos/ffmpeg" -hide_banner -loglevel error -i "$work_dir/sample.m4a" -f null -
"$macos/ffmpeg" -hide_banner -loglevel error -i "$work_dir/sample.m4a" -c:a libmp3lame -b:a 128k "$work_dir/sample.mp3"
"$macos/ffmpeg" -hide_banner -loglevel error -i "$work_dir/sample.mp3" -f null -
"$macos/llama-helper" </dev/null

# Verify that the packaged Sherpa library resolves and ORT exposes the API used by ort rc.10.
python3 - "$frameworks" <<'PY'
import ctypes
import pathlib
import sys

frameworks = pathlib.Path(sys.argv[1])
ctypes.CDLL(str(frameworks / "libsherpa-onnx-c-api.dylib"))
ort = ctypes.CDLL(str(frameworks / "libonnxruntime.1.27.0.dylib"))

class OrtApiBase(ctypes.Structure):
    _fields_ = [("get_api", ctypes.CFUNCTYPE(ctypes.c_void_p, ctypes.c_uint32))]

ort.OrtGetApiBase.restype = ctypes.POINTER(OrtApiBase)
if not ort.OrtGetApiBase().contents.get_api(22):
    raise SystemExit("Bundled ONNX Runtime does not expose API version 22")
PY

version=$(/usr/libexec/PlistBuddy -c 'Print CFBundleShortVersionString' "$info")
output="$target_dir/macos-preview"
dmg="ABC-Translate-$version-macOS-arm64.dmg"
mkdir -p "$output" "$work_dir/disk"
ditto "$app" "$work_dir/disk/ABC Translate.app"
ln -s /Applications "$work_dir/disk/Applications"
cp "$work_dir/ffmpeg-$ffmpeg_version/COPYING.LGPLv2.1" "$work_dir/disk/FFmpeg-LICENSE.txt"
cp "$work_dir/lame-3.100/COPYING" "$work_dir/disk/LAME-LICENSE.txt"
cp "$ffmpeg_archive" "$lame_archive" "$output/"
hdiutil create -ov -volname 'ABC Translate' -srcfolder "$work_dir/disk" -format UDZO "$output/$dmg"
hdiutil verify "$output/$dmg"
(
  cd "$output"
  shasum -a 256 "$dmg" "ffmpeg-$ffmpeg_version.tar.xz" "lame-3.100.tar.gz" > SHA256SUMS.txt
)
