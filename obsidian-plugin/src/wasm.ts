declare const __WASM_BASE64__: string;

export interface WideMdModule {
  wide_md_format(inputLen: number, width: number): number;
  wide_md_unwrap(inputLen: number): number;
  wide_md_result_len(): number;
  wide_md_input_base(): number;
  memory: WebAssembly.Memory;
}

let modulePromise: Promise<WideMdModule> | undefined;

async function loadModule(): Promise<WideMdModule> {
  if (!modulePromise) {
    modulePromise = instantiate();
  }
  return modulePromise;
}

async function instantiate(): Promise<WideMdModule> {
  const bytes = Uint8Array.from(atob(__WASM_BASE64__), (c) => c.charCodeAt(0));
  const { instance } = await WebAssembly.instantiate(bytes, {
    env: { abort: () => {} },
  });
  return instance.exports as unknown as WideMdModule;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/**
 * Formats Markdown, removing artificial hard wrapping.
 *
 * When `width` is 0, prose is unwrapped to one line per paragraph;
 * otherwise prose is reflowed to at most `width` display columns.
 */
export async function formatMarkdown(
  input: string,
  width: number
): Promise<string> {
  const module = await loadModule();
  const inputBytes = encoder.encode(input);
  const base = module.wide_md_input_base();
  new Uint8Array(module.memory.buffer).set(inputBytes, base);
  const ptr = module.wide_md_format(inputBytes.length, width);
  const len = module.wide_md_result_len();
  // Re-read the memory view: the call may have grown the linear memory.
  return decoder.decode(
    new Uint8Array(module.memory.buffer, ptr, len)
  );
}

/**
 * Unwraps Markdown without width limits (one line per paragraph).
 */
export async function unwrapMarkdown(input: string): Promise<string> {
  return formatMarkdown(input, 0);
}