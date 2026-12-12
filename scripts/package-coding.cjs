const { api } = require('@electron-forge/core');
const { execFileSync } = require('node:child_process');
const path = require('node:path');

async function packageCoding() {
  const outDir = path.resolve('out/voice-preview');
  await api.package({ outDir });
  if (process.platform === 'darwin') {
    // Use the same signing identity for updates when a local identity is configured.
    const identity = process.env.VOICE_SIGN_IDENTITY || '-';
    const bundle = path.join(outDir, 'voice-to-text-darwin-' + process.arch, 'voice-to-text.app');
    execFileSync('/usr/bin/codesign', ['--force', '--deep', '--sign', identity, bundle], { stdio: 'inherit' });
    execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', bundle], { stdio: 'inherit' });
  }
  console.log('Build complete', outDir);
}
packageCoding().catch(error => { console.error(error); process.exitCode = 1; });
