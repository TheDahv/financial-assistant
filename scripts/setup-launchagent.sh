#!/bin/bash
set -e

echo "Setting up Financial Assistant LaunchAgent..."

# Ensure LaunchAgents directory exists
mkdir -p ~/Library/LaunchAgents

# Get the repo path
REPO_PATH="$( cd "$( dirname "${BASH_SOURCE[0]}" )/.." && pwd )"
NODE_PATH=$(which node)

echo "Repo path: $REPO_PATH"
echo "Node path: $NODE_PATH"

# Create the plist file
cat > ~/Library/LaunchAgents/com.home.financial-assistant.plist << EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>com.home.financial-assistant</string>
  <key>ProgramArguments</key>
  <array>
    <string>$NODE_PATH</string>
    <string>$REPO_PATH/dist/index.js</string>
  </array>
  <key>WorkingDirectory</key>
  <string>$REPO_PATH</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    <string>/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin</string>
    <key>HOME</key>
    <string>$HOME</string>
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <dict>
    <key>SuccessfulExit</key>
    <false/>
  </dict>
  <key>StandardOutPath</key>
  <string>/tmp/financial-assistant.log</string>
  <key>StandardErrorPath</key>
  <string>/tmp/financial-assistant-error.log</string>
  <key>Nice</key>
  <integer>10</integer>
</dict>
</plist>
EOF

echo "✅ Created plist at ~/Library/LaunchAgents/com.home.financial-assistant.plist"

# Load the service
echo "Loading LaunchAgent..."
launchctl load ~/Library/LaunchAgents/com.home.financial-assistant.plist

# Wait a moment for it to load
sleep 1

# Verify it's running
echo "Verifying service..."
if launchctl list | grep -q "com.home.financial-assistant"; then
  echo "✅ Service is loaded and running!"
  launchctl list | grep "com.home.financial-assistant"
else
  echo "❌ Service failed to load. Check logs:"
  echo "  tail -f /tmp/financial-assistant-error.log"
  exit 1
fi

echo ""
echo "Service setup complete! To check logs:"
echo "  tail -f /tmp/financial-assistant.log"
echo "  tail -f /tmp/financial-assistant-error.log"
