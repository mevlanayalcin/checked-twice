#!/bin/sh
# Scan the Sprite for provider credential patterns.
# Expected result: no matches. (The owner passphrase and session secret live in ~/twice/.env;
# they are secrets, and the UI says so. What must NOT be on the Sprite are provider API keys.)
cd "$HOME" || exit 1
echo "Scanning $HOME for provider credential patterns..."
matches=$(grep -rInE 'sk-[A-Za-z0-9]{20,}|sk-or-v1-|sk-ant-|ghp_[A-Za-z0-9]{20,}|github_pat_|xox[baprs]-|AIza[0-9A-Za-z_-]{30,}|-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----' \
  "$HOME" --exclude-dir=node_modules --exclude-dir=.cache --exclude-dir=.local --exclude-dir=.npm --exclude-dir=.cargo --exclude-dir=.rustup --exclude-dir=.venv --exclude=scan-secrets.sh --exclude-dir=.git 2>/dev/null | head -20)
if [ -z "$matches" ]; then
  echo "No provider credential patterns found on the Sprite."
else
  echo "FOUND:"; echo "$matches"
fi
