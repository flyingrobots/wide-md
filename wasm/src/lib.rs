//! WebAssembly bindings for the wide-md Markdown formatter.
//!
//! The exported functions follow a simple length protocol: the caller writes
//! the input bytes into exported memory at `wide_md_input_base()`, calls an
//! exported function, and reads the result back from the returned pointer.
//! Result lengths are read with `wide_md_result_len()`. All result memory is
//! owned by Rust, so the JS side never frees a pointer it did not allocate.

use std::cell::RefCell;
use std::num::NonZeroUsize;
use std::panic::{self, AssertUnwindSafe};

use wide_md::{FormatOptions, format_markdown, unwrap_markdown};

thread_local! {
    /// Length in bytes of the most recent result, read after each call.
    static RESULT_LEN: RefCell<usize> = const { RefCell::new(0) };
}

/// Formats Markdown, removing artificial hard wrapping.
///
/// The caller writes the UTF-8 input into exported memory starting at
/// [`wide_md_input_base`] and passes its length as `input_len`. When
/// `width` is 0, prose is unwrapped to one line per paragraph; otherwise
/// prose is reflowed to at most `width` display columns.
///
/// Returns a pointer to the result bytes. The result is NUL-terminated and
/// its length is available from [`wide_md_result_len`].
///
/// # Safety
/// This function is exported for use from JavaScript via WebAssembly.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn wide_md_format(input_len: usize, width: usize) -> *mut u8 {
    let result = catch_unwind(|| {
        let input = unsafe { read_input(input_len) };
        let options = FormatOptions {
            width: NonZeroUsize::new(width),
        };
        match format_markdown(input, options) {
            Ok(output) => output.into_bytes(),
            Err(error) => error.to_string().into_bytes(),
        }
    });
    match result {
        Ok(bytes) => unsafe { finish(bytes) },
        Err(_) => unsafe { finish(b"panicked while formatting".to_vec()) },
    }
}

/// Unwraps Markdown without width limits (one line per paragraph).
///
/// The caller writes the UTF-8 input into exported memory starting at
/// [`wide_md_input_base`] and passes its length as `input_len`.
///
/// Returns a pointer to the result bytes. The result is NUL-terminated and
/// its length is available from [`wide_md_result_len`].
///
/// # Safety
/// This function is exported for use from JavaScript via WebAssembly.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn wide_md_unwrap(input_len: usize) -> *mut u8 {
    let result = catch_unwind(|| {
        let input = unsafe { read_input(input_len) };
        match unwrap_markdown(input) {
            Ok(output) => output.into_bytes(),
            Err(error) => error.to_string().into_bytes(),
        }
    });
    match result {
        Ok(bytes) => unsafe { finish(bytes) },
        Err(_) => unsafe { finish(b"panicked while unwrapping".to_vec()) },
    }
}

/// Returns the length in bytes of the most recent result returned by
/// `wide_md_format` or `wide_md_unwrap`.
///
/// # Safety
/// This function is exported for use from JavaScript via WebAssembly.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn wide_md_result_len() -> usize {
    RESULT_LEN.with(|len| *len.borrow())
}

/// Returns the base address at which the caller should write input bytes.
///
/// # Safety
/// This function is exported for use from JavaScript via WebAssembly.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn wide_md_input_base() -> usize {
    1024
}

/// Reads `input_len` bytes of input from exported memory.
///
/// # Safety
/// The caller must have written `input_len` bytes at the input base.
unsafe fn read_input(input_len: usize) -> &'static str {
    if input_len == 0 {
        return "";
    }
    let bytes: Vec<u8> = unsafe {
        let ptr = 1024usize;
        std::slice::from_raw_parts(ptr as *const u8, input_len).to_vec()
    };
    // SAFETY: the caller wrote UTF-8 bytes; the Vec is leaked so the
    // reference survives any subsequent wasm memory growth.
    let leaked: &'static mut [u8] = Box::leak(bytes.into_boxed_slice());
    // SAFETY: the caller wrote UTF-8 bytes.
    unsafe { std::str::from_utf8_unchecked(leaked) }
}

/// Stores `bytes` as the current result and returns a pointer to it.
unsafe fn finish(bytes: Vec<u8>) -> *mut u8 {
    RESULT_LEN.with(|len| *len.borrow_mut() = bytes.len());
    let mut vec = bytes;
    vec.push(0);
    let ptr = vec.as_mut_ptr();
    std::mem::forget(vec);
    ptr
}

/// Runs `body`, converting a panic into an empty result.
fn catch_unwind<F: FnOnce() -> Vec<u8>>(body: F) -> Result<Vec<u8>, ()> {
    let previous = panic::take_hook();
    panic::set_hook(Box::new(|_| {}));
    let result: Result<Vec<u8>, Box<dyn std::any::Any + Send>> =
        panic::catch_unwind(AssertUnwindSafe(body));
    panic::set_hook(previous);
    result.map_err(|_| ())
}