#!/bin/bash
# Builds Margin.app into ~/Applications with Apple's Command Line Tools; Xcode isn't needed.
set -euo pipefail
cd "$(dirname "$0")"
CLT=/Library/Developer/CommandLineTools
APP="$HOME/Applications/Margin.app"
EXT="$APP/Contents/PlugIns/Margin Extension.appex"
IDENTITY="${MARGIN_IDENTITY:-$(security find-identity -v -p codesigning | awk '/Apple Development/ { print $2; exit }')}"
[ -n "$IDENTITY" ] || { echo "No Apple Development certificate found. The README says how to get one." >&2; exit 1; }
VERSION="1.0.$(date +%Y%m%d%H%M%S)"
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$EXT/Contents/MacOS" "$EXT/Contents/Resources" "$HOME/Margin/pages"
CC=("$CLT/usr/bin/clang" -isysroot "$CLT/SDKs/MacOSX.sdk" -arch arm64 -mmacosx-version-min=14.4 -fobjc-arc -O2 -Wall -framework Foundation -framework SafariServices)
"${CC[@]}" -framework Cocoa native/App.m -o "$APP/Contents/MacOS/Margin"
"${CC[@]}" -fapplication-extension -Wl,-e,_NSExtensionMain native/Handler.m -o "$EXT/Contents/MacOS/Margin Extension"
cp ext/* "$EXT/Contents/Resources/"
sed -i '' "s/__BUILD__/$(date +%s)/" "$EXT/Contents/Resources/content.js"
plist() { # file, executable, id, type, rest
  cat > "$1" <<P
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>$2</string>
<key>CFBundleIdentifier</key><string>$3</string>
<key>CFBundleName</key><string>Margin</string>
<key>CFBundleDisplayName</key><string>Margin</string>
<key>CFBundlePackageType</key><string>$4</string>
<key>CFBundleInfoDictionaryVersion</key><string>6.0</string>
<key>CFBundleShortVersionString</key><string>1.0</string>
<key>CFBundleVersion</key><string>$VERSION</string>
<key>CFBundleSupportedPlatforms</key><array><string>MacOSX</string></array>
<key>LSMinimumSystemVersion</key><string>14.4</string>
$5
</dict></plist>
P
}
plist "$APP/Contents/Info.plist" "Margin" dev.pierrev.margin APPL '<key>NSPrincipalClass</key><string>NSApplication</string>'
plist "$EXT/Contents/Info.plist" "Margin Extension" dev.pierrev.margin.extension 'XPC!' '<key>NSExtension</key><dict><key>NSExtensionPointIdentifier</key><string>com.apple.Safari.web-extension</string><key>NSExtensionPrincipalClass</key><string>SafariWebExtensionHandler</string></dict>'
codesign --force --sign "$IDENTITY" --timestamp=none --options runtime --entitlements native/extension.entitlements "$EXT"
codesign --force --sign "$IDENTITY" --timestamp=none --options runtime --entitlements native/app.entitlements "$APP"
codesign --verify --deep --strict "$APP"
# Safari can miss a rebuilt extension until its app is registered and opened again.
/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister -f "$APP"
echo "Built $APP"
