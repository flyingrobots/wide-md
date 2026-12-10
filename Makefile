.PHONY: install-plugin test

# Install the wide-md Obsidian plugin into a vault.
# Usage: make install-plugin VAULT=/path/to/vault
install-plugin:
	./install-plugin.sh $(VAULT)

test:
	cargo test