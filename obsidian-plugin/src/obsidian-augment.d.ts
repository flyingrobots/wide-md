import "obsidian";

declare module "obsidian" {
  interface Vault {
    getConfig(key: string): boolean;
    setConfig(key: string, value: boolean): void;
    on(name: "config-changed", callback: (key: string) => any, ctx?: any): EventRef;
  }
}