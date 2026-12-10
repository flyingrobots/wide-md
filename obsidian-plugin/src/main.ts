import { Editor, ItemView, MarkdownView, MarkdownRenderer, Plugin, WorkspaceLeaf } from "obsidian";
import { formatMarkdown } from "./wasm";

const VIEW_TYPE = "wide-md-preview";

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
  async onload() {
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

    this.addRibbonIcon("text-cursor", "Format note with wide-md", () => {
      const view = this.app.workspace.getActiveViewOfType(MarkdownView);
      if (view) {
        void this.formatEditor(view.editor);
      }
    });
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
    this.updateReadableWidth();
    this.registerEvent(
      this.app.vault.on("config-changed", () => this.updateReadableWidth())
    );
  }

  private updateReadableWidth(): void {
    // wide-md always fills the viewport width; never apply the readable
    // line width constraint here.
    this.previewEl.removeClass("is-readable-line-width");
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
        console.log("wide-md: found markdown view, file:", view.file?.path, "has file:", !!view.file);
        if (view.file) {
          const cache = this.app.metadataCache.getFileCache(view.file);
          console.log("wide-md: cache:", cache ? "exists" : "null", "frontmatter:", cache?.frontmatter);
          frontmatter = cache?.frontmatter as Record<string, unknown> | undefined;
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
// Load the preview CSS
function loadPreviewCSS(): void {
  const css = `
.wide-md-preview {
  padding: var(--size-4-8);
  max-width: var(--file-line-width);
  margin: 0 auto;
}

.wide-md-preview pre {
  background: var(--code-background);
  border-radius: var(--radius-s);
  padding: var(--size-4-3);
  overflow-x: auto;
}

.wide-md-preview code {
  background: var(--code-background);
  border-radius: var(--radius-s);
  padding: 0.1em 0.3em;
}

.wide-md-preview blockquote {
  border-left: 2px solid var(--quote-border);
  padding-left: var(--size-4-3);
  margin-left: 0;
}
`;
  const style = document.createElement("style");
  style.textContent = css;
  document.head.appendChild(style);
}
