const path = require('node:path');
const { FusesPlugin } = require('@electron-forge/plugin-fuses');
const { FuseV1Options, FuseVersion } = require('@electron/fuses');

const ocr = require('./scripts/build-ocr.cjs')();
const icon = path.join(__dirname, 'assets', 'icon');

module.exports = {
  packagerConfig: {
    appBundleId: 'com.electron.voice-to-text',
    electronZipDir: process.env.ELECTRON_ZIP_DIR,
    icon,
    extraResource: [`${icon}.png`, ocr].filter(Boolean),
    // Vite externalizes the ASR and database modules. Forge prunes development dependencies.
    ignore: file => Boolean(file) && !/^\/(?:package\.json$|\.vite(?:\/|$)|node_modules(?:\/|$))/.test(file),
    asar: {
      unpack: '{**/*.{node,dylib,so,dll},**/audiotee/bin/audiotee}',
    },
    extendInfo: {
      NSScreenCaptureUsageDescription: '由你选择屏幕区域或窗口，截图仅在确认发送后用于问答。',
      NSMicrophoneUsageDescription: '需要使用麦克风进行语音识别',
      NSAudioCaptureUsageDescription: '需要捕获系统音频以识别面试官语音',
    },
  },
  rebuildConfig: {},
  makers: [
    {
      name: '@electron-forge/maker-squirrel',
      config: { setupIcon: `${icon}.ico` },
    },
    {
      name: '@electron-forge/maker-dmg',
      config: {
        format: 'ULFO',
      },
    },
    {
      name: '@electron-forge/maker-zip',
      platforms: ['darwin'],
    },
    {
      name: '@electron-forge/maker-deb',
      config: { options: { icon: `${icon}.png` } },
    },
    {
      name: '@electron-forge/maker-rpm',
      config: { options: { icon: `${icon}.png` } },
    },
  ],
  plugins: [
    {
      name: '@electron-forge/plugin-vite',
      config: {
        // `build` can specify multiple entry builds, which can be Main process, Preload scripts, Worker process, etc.
        // If you are familiar with Vite configuration, it will look really familiar.
        build: [
          {
            // `entry` is just an alias for `build.lib.entry` in the corresponding file of `config`.
            entry: 'src/main.js',
            config: 'vite.main.config.mjs',
            target: 'main',
          },
          {
            entry: 'src/preload.js',
            config: 'vite.preload.config.mjs',
            target: 'preload',
          },
        ],
        renderer: [
          {
            name: 'main_window',
            config: 'vite.renderer.config.mjs',
          },
        ],
      },
    },
    // Fuses are used to enable/disable various Electron functionality
    // at package time, before code signing the application
    new FusesPlugin({
      version: FuseVersion.V1,
      [FuseV1Options.RunAsNode]: false,
      [FuseV1Options.EnableCookieEncryption]: true,
      [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
      [FuseV1Options.EnableNodeCliInspectArguments]: false,
      [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
      [FuseV1Options.OnlyLoadAppFromAsar]: true,
    }),
  ],
};
