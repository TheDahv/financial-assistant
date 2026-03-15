#!/bin/bash

REPO_DIR=/Users/thedahv/Development/financial-assistant

# Change to repo directory and ensure .env is readable
cd "$REPO_DIR"

# Verify .env exists
if [ ! -f "$REPO_DIR/.env" ]; then
  echo "ERROR: .env file not found at $REPO_DIR/.env" >> /tmp/financial-assistant-error.log
  exit 1
fi

# Set NODE_ENV and explicitly point to .env location
export NODE_ENV=production
export DOTENV_PATH="$REPO_DIR/.env"

# Start the application using full node path
# The Node app uses dotenv/config to load .env automatically from current directory
exec /Users/thedahv/.nvm/versions/node/v22.16.0/bin/node dist/index.js
