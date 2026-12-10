fn main() {
    #[cfg(feature = "cli")]
    std::process::exit(wide_md::cli::main_entry());
    #[cfg(not(feature = "cli"))]
    {
        eprintln!("wide-md was built without the `cli` feature; rebuild with --features cli to get the command-line binary");
        std::process::exit(1);
    }
}
