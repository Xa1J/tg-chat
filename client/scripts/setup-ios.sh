#!/usr/bin/env bash
# Builds the iPhone app project and opens it in Xcode.  Run on a Mac:  npm run iphone
# Needs: Xcode (App Store) and Node.js.  Re-run it after changing the chat code.
set -euo pipefail
cd "$(dirname "$0")/.."

command -v xcodebuild >/dev/null || { echo "Install Xcode from the App Store first, open it once, then re-run."; exit 1; }

echo "==> Installing packages"
[ -d node_modules ] || npm install --no-audit --no-fund

echo "==> Building the chat app"
npx vite build

if [ ! -d ios ]; then
  echo "==> Creating the Xcode project"
  if command -v pod >/dev/null; then npx cap add ios
  else npx cap add ios --packagemanager SPM   # Swift Package Manager: no CocoaPods needed
  fi
fi
npx cap sync ios

# Capacitor 6 creates the project for iOS 13; current Xcode only supports iOS 15+
sed -i '' 's/IPHONEOS_DEPLOYMENT_TARGET = 1[0-4]\.0;/IPHONEOS_DEPLOYMENT_TARGET = 15.0;/' ios/App/App.xcodeproj/project.pbxproj
# @UIApplicationMain is deprecated in current Swift; @main does the same
sed -i '' 's/^@UIApplicationMain$/@main/' ios/App/App/AppDelegate.swift
# The current iOS SDK requires the scene life cycle; Capacitor 6's template doesn't have it yet
grep -q SceneDelegate ios/App/App/AppDelegate.swift || { echo; cat scripts/ios-scene-delegate.swift; } >> ios/App/App/AppDelegate.swift

echo "==> Allowing the app to talk to the chat server on your Wi-Fi"
PLIST=ios/App/App/Info.plist
PB=/usr/libexec/PlistBuddy
$PB -c "Delete :NSAppTransportSecurity" "$PLIST" 2>/dev/null || true
$PB -c "Add :NSAppTransportSecurity dict" \
    -c "Add :NSAppTransportSecurity:NSAllowsArbitraryLoads bool true" \
    -c "Add :NSAppTransportSecurity:NSAllowsLocalNetworking bool true" "$PLIST"
$PB -c "Delete :NSLocalNetworkUsageDescription" "$PLIST" 2>/dev/null || true
$PB -c "Add :NSLocalNetworkUsageDescription string 'TG Chat connects to your chat server on this network.'" "$PLIST"
for key in NSPhotoLibraryUsageDescription NSCameraUsageDescription; do
  $PB -c "Delete :$key" "$PLIST" 2>/dev/null || true
done
$PB -c "Add :NSPhotoLibraryUsageDescription string 'Choose photos and videos to send in chats.'" "$PLIST"
$PB -c "Add :NSCameraUsageDescription string 'Take photos and videos to send in chats.'" "$PLIST"
$PB -c "Delete :UIApplicationSceneManifest" "$PLIST" 2>/dev/null || true
$PB -c "Add :UIApplicationSceneManifest dict" \
    -c "Add :UIApplicationSceneManifest:UIApplicationSupportsMultipleScenes bool false" \
    -c "Add :UIApplicationSceneManifest:UISceneConfigurations dict" \
    -c "Add :UIApplicationSceneManifest:UISceneConfigurations:UIWindowSceneSessionRoleApplication array" \
    -c "Add :UIApplicationSceneManifest:UISceneConfigurations:UIWindowSceneSessionRoleApplication:0 dict" \
    -c "Add :UIApplicationSceneManifest:UISceneConfigurations:UIWindowSceneSessionRoleApplication:0:UISceneConfigurationName string 'Default Configuration'" \
    -c "Add :UIApplicationSceneManifest:UISceneConfigurations:UIWindowSceneSessionRoleApplication:0:UISceneDelegateClassName string '\$(PRODUCT_MODULE_NAME).SceneDelegate'" \
    -c "Add :UIApplicationSceneManifest:UISceneConfigurations:UIWindowSceneSessionRoleApplication:0:UISceneStoryboardFile string Main" "$PLIST"

echo "==> App icon"
npx --yes @capacitor/assets@3 generate --ios --assetPath assets >/dev/null 2>&1 \
  && echo "    icon set" || echo "    (skipped: default icon will be used)"

echo "==> Opening Xcode"
npx cap open ios
cat <<'MSG'

In Xcode:
  1. Click "App" in the left sidebar → "Signing & Capabilities" tab
     → Team: choose your Apple ID (Add Account… if it's not listed).
  2. Plug in your iPhone, pick it at the top of the window, press ▶ Run.
  3. First time only, on the iPhone: Settings → Privacy & Security → Developer Mode → On,
     and Settings → General → VPN & Device Management → trust your Apple ID.
MSG
