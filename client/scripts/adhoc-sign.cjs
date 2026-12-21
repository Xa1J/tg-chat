// electron-builder "afterPack" hook.
// Apple Silicon Macs refuse to open apps without a signature ("TG Chat is damaged").
// We have no paid Apple developer certificate, so sign the app "ad-hoc" (codesign -s -),
// which is enough for it to run on the Mac that built it.
const { execFileSync } = require('child_process');
const path = require('path');

exports.default = async function adhocSign(context) {
  if (context.electronPlatformName !== 'darwin') return;
  const app = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`);
  console.log(`  • ad-hoc signing ${app}`);
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', app], { stdio: 'inherit' });
};
