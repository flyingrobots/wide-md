#!/usr/bin/env bash
#
# install-plugin.sh — build the wide-md Obsidian plugin and install it into a vault.
#
# Usage:
#   ./install-plugin.sh /path/to/vault
#   ./install-plugin.sh ~/test-vault/test-vault
#
# The vault path may be the vault root (the directory containing .obsidian) or
# the .obsidian directory itself.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PLUGIN_DIR="$SCRIPT_DIR/obsidian-plugin"
WASM_DIR="$SCRIPT_DIR/wasm"

if [[ $# -lt 1 ]]; then
  echo "Usage: $0 /path/to/obsidian/vault" >&2
  exit 1
fi

VAULT_PATH="$1"

# Resolve to the vault root (the directory containing .obsidian).
if [[ -d "$VAULT_PATH/.obsidian" ]]; then
  VAULT_ROOT="$VAULT_PATH"
elif [[ "$(basename "$VAULT_PATH")" == ".obsidian" ]]; then
  VAULT_ROOT="$(dirname "$VAULT_PATH")"
else
  echo "Error: $VAULT_PATH is not an Obsidian vault (no .obsidian directory found)." >&2
  exit 1
fi

OBSIDIAN_DIR="$VAULT_ROOT/.obsidian"
PLUGIN_INSTALL_DIR="$OBSIDIAN_DIR/plugins/wide-md"

echo "Vault: $VAULT_ROOT"
echo "Building WASM module..."

# Build the WASM module using the rustup toolchain (Homebrew rustc lacks wasm std).
RUSTUP_TOOLCHAIN="$(rustup which --toolchain stable rustc 2>/dev/null | xargs dirname | xargs dirname)"
if [[ -z "$RUSTUP_TOOLCHAIN" || ! -d "$RUSTUP_TOOLCHAIN" ]]; then
  echo "Error: rustup stable toolchain not found. Install with: rustup toolchain install stable" >&2
  exit 1
fi

CARGO_BIN="$RUSTUP_TOOLCHAIN/bin/cargo"
RUSTC_BIN="$RUSTUP_TOOLCHAIN/bin/rustc"

if [[ ! -x "$CARGO_BIN" ]]; then
  echo "Error: cargo not found at $CARGO_BIN" >&2
  exit 1
fi

(cd "$WASM_DIR" && RUSTC="$RUSTC_BIN" "$CARGO_BIN" build --release --target wasm32-unknown-unknown)

WASM_PATH="$WASM_DIR/target/wasm32-unknown-unknown/release/wide_md_wasm.wasm"
if [[ ! -f "$WASM_PATH" ]]; then
  echo "Error: WASM module not found at $WASM_PATH" >&2
  exit 1
fi

echo "Building Obsidian plugin bundle..."
(cd "$PLUGIN_DIR" && npm run build)

BUNDLE_PATH="$PLUGIN_DIR/main.js"
if [[ ! -f "$BUNDLE_PATH" ]]; then
  echo "Error: plugin bundle not found at $BUNDLE_PATH" >&2
  exit 1
fi

echo "Installing to $PLUGIN_INSTALL_DIR..."
mkdir -p "$PLUGIN_INSTALL_DIR"
cp "$BUNDLE_PATH" "$PLUGIN_INSTALL_DIR/main.js"
cp "$PLUGIN_DIR/manifest.json" "$PLUGIN_INSTALL_DIR/manifest.json"

echo ""
echo "Installed wide-md to $PLUGIN_INSTALL_DIR"
echo "Reload Obsidian (Cmd+R) or toggle the plugin off/on to activate it."