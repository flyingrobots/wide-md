import {
  Editor,
  ItemView,
  MarkdownView,
  MarkdownRenderer,
  Plugin,
  PluginSettingTab,
  Setting,
  WorkspaceLeaf,
} from "obsidian";
import { formatMarkdown } from "./wasm";

const VIEW_TYPE = "wide-md-preview";

interface WideMdSettings {
  readingModeEnabled: boolean;
}

const DEFAULT_SETTINGS: WideMdSettings = {
  readingModeEnabled: true,
};

// The previewMode sub-view exposes a private `set(data, clear)` method that
// feeds the raw source into the reading-mode renderer. We wrap it once per
// MarkdownView so Reading mode renders wide-md-formatted source. This is a
// private API and may break across Obsidian versions.
const patchedViews = new WeakMap<object, (data: string, clear: boolean) => void>();

function patchReadingMode(view: MarkdownView, enabled: boolean): void {
  const previewMode = (view as any).previewMode;
  if (!previewMode || typeof previewMode.set !== "function") {
    return;
  }
  const existing = patchedViews.get(view);
  if (existing) {
    if (!enabled) {
      previewMode.set = existing;
      patchedViews.delete(view);
    }
    return;
  }
  const originalSet = previewMode.set.bind(previewMode);
  patchedViews.set(view, originalSet);
  if (enabled) {
    previewMode.set = (data: string, clear: boolean) => {
      void formatMarkdown(data, 0).then(
        (formatted) => originalSet(formatted, clear),
        () => originalSet(data, clear)
      );
    };
  }
}

function stripFrontmatter(source: string): string {
  if (!source.startsWith("---\n")) {
    return source;
  }
  const end = source.indexOf("\n---\n", 4);
  if (end === -1) {
    return source;
  }
  return source.slice(end + 5);
}

export default class WideMdPlugin extends Plugin {
  settings: WideMdSettings = { ...DEFAULT_SETTINGS };

  async onload() {
    await this.loadSettings();

    this.registerView(
      VIEW_TYPE,
      (leaf: WorkspaceLeaf) => new WideMdPreviewView(leaf)
    );

    this.addCommand({
      id: "format-note-with-wide-md",
      name: "Format note with wide-md",
      editorCallback: (editor, ctx) => {
        void this.formatEditor(editor);
      },
    });

    this.addCommand({
      id: "toggle-wide-md-preview",
      name: "Toggle wide-md preview",
      callback: () => {
        void this.togglePreview();
      },
    });

    this.addCommand({
      id: "toggle-wide-md-reading-mode",
      name: "Toggle wide-md in Reading mode",
      callback: () => {
        void this.toggleReadingMode();
      },
    });

    this.addSettingTab(new WideMdSettingTab(this.app, this));

    // Patch any markdown views that are already open, and patch new ones as
    // they open so Reading mode renders wide-md-formatted source.
    for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
      const view = leaf.view;
      if (view instanceof MarkdownView) {
        patchReadingMode(view, this.settings.readingModeEnabled);
      }
    }
    this.registerEvent(
      this.app.workspace.on("file-open", (file) => {
        const view = this.app.workspace.getActiveViewOfType(MarkdownView);
        if (view) {
          patchReadingMode(view, this.settings.readingModeEnabled);
        }
      })
    );
  }

  async loadSettings(): Promise<void> {
    const data = (await this.loadData()) as Partial<WideMdSettings> | null;
    this.settings = { ...DEFAULT_SETTINGS, ...(data ?? {}) };
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
  }

  private async formatEditor(editor: Editor): Promise<void> {
    const source = editor.getValue();
    const formatted = await formatMarkdown(source, 0);
    editor.setValue(formatted);
  }

  private async togglePreview(): Promise<void> {
    const { workspace } = this.app;
    const existing = workspace.getLeavesOfType(VIEW_TYPE);
    if (existing.length > 0) {
      workspace.detachLeavesOfType(VIEW_TYPE);
      return;
    }
    const leaf = workspace.getLeaf("tab");
    await leaf.setViewState({ type: VIEW_TYPE, active: true });
    workspace.revealLeaf(leaf);
  }

  private async toggleReadingMode(): Promise<void> {
    this.settings.readingModeEnabled = !this.settings.readingModeEnabled;
    await this.saveSettings();
    for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
      const view = leaf.view;
      if (view instanceof MarkdownView) {
        patchReadingMode(view, this.settings.readingModeEnabled);
        // Force the currently open view to re-render so the toggle takes
        // effect immediately, even in Reader mode.
        const data = view.getViewData();
        view.setViewData(data, false);
      }
    }
  }
}

class WideMdSettingTab extends PluginSettingTab {
  private plugin: WideMdPlugin;

  constructor(app: import("obsidian").App, plugin: WideMdPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();

    new Setting(containerEl)
      .setName("Format Reading mode with wide-md")
      .setDesc(
        "Run the wide-md formatter on note source before Obsidian renders it in Reading mode. Edit mode is never affected."
      )
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.readingModeEnabled)
          .onChange(async (value) => {
            this.plugin.settings.readingModeEnabled = value;
            await this.plugin.saveSettings();
            for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
              const view = leaf.view;
              if (view instanceof MarkdownView) {
                patchReadingMode(view, value);
                const data = view.getViewData();
                view.setViewData(data, false);
              }
            }
          })
      );
  }
}

class WideMdPreviewView extends ItemView {
  private previewEl: HTMLElement;
  private sizerEl: HTMLElement;
  private debounceTimer: number | undefined;

  constructor(leaf: WorkspaceLeaf) {
    super(leaf);
    // Mirror Obsidian's markdown view structure so native styles apply:
    // .markdown-preview-view provides padding/font/scroll, and the
    // is-readable-line-width class on it constrains the sizer width.
    this.previewEl = this.contentEl.createDiv("markdown-preview-view markdown-rendered show-properties");
    this.sizerEl = this.previewEl.createDiv("markdown-preview-sizer");
  }

  getViewType(): string {
    return VIEW_TYPE;
  }

  getDisplayText(): string {
    return "wide-md preview";
  }

  getIcon(): string {
    return "text-cursor";
  }

  async onOpen() {
    this.registerEvent(
      this.app.workspace.on("editor-change", () => {
        this.scheduleRefresh();
      })
    );
    this.registerEvent(
      this.app.workspace.on("active-leaf-change", () => {
        this.scheduleRefresh();
      })
    );
    this.scheduleRefresh();
  }

  async onClose() {
    if (this.debounceTimer !== undefined) {
      window.clearTimeout(this.debounceTimer);
    }
  }

  private scheduleRefresh(): void {
    if (this.debounceTimer !== undefined) {
      window.clearTimeout(this.debounceTimer);
    }
    this.debounceTimer = window.setTimeout(() => {
      void this.refresh();
    }, 300);
  }

  private async refresh(): Promise<void> {
    // The preview leaf itself is often the active view, so search all leaves
    // for a MarkdownView instead of only the active one.
    const leaves = this.app.workspace.getLeavesOfType("markdown");
    let source: string | undefined;
    let sourcePath = "";
    let frontmatter: Record<string, unknown> | undefined;
    for (const leaf of leaves) {
      const view = leaf.view;
      if (view instanceof MarkdownView) {
        source = view.editor.getValue();
        sourcePath = view.file?.path ?? "";
        if (view.file) {
          const cache = this.app.metadataCache.getFileCache(view.file);
          frontmatter = cache?.frontmatter as
            | Record<string, unknown>
            | undefined;
        }
        break;
      }
    }
    if (source === undefined) {
      this.sizerEl.empty();
      return;
    }
    const stripped = stripFrontmatter(source);
    const formatted = await formatMarkdown(stripped, 0);
    this.sizerEl.empty();
    if (frontmatter) {
      this.renderFrontmatter(frontmatter);
    }
    await MarkdownRenderer.render(this.app, formatted, this.sizerEl, sourcePath, this);
  }

  private renderFrontmatter(frontmatter: Record<string, unknown>): void {
    const propsEl = this.sizerEl.createDiv("metadata-container");
    const propsTable = propsEl.createEl("table");
    for (const [key, value] of Object.entries(frontmatter)) {
      const row = propsTable.createEl("tr");
      row.createEl("td", { text: key, cls: "metadata-key" });
      row.createEl("td", { text: String(value ?? ""), cls: "metadata-value" });
    }
  }
}