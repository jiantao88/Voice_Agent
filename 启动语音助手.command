#!/bin/zsh
set -eu
cd "${0:A:h}"
bundle="$PWD/out/voice-preview/voice-to-text-darwin-$(uname -m)/voice-to-text.app"
if [[ ! -d "$bundle" ]]; then
  echo '请先在项目目录运行 npm run package:live'
  exit 1
fi
/usr/bin/open --env "VOICE_AGENT_ENV_FILE=$PWD/.env" "$bundle"
