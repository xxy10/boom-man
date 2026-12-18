// Tauri host for BLASTBOUND. The game assets are embedded into the binary; the
// system WebView2 runtime (Chromium, GPU accelerated) renders them without any
// browser chrome. The same lib target is reused for the future Android build.
#[cfg(target_os = "windows")]
fn configure_webview2() {
    // Prefer a co-located fixed runtime when one is shipped; otherwise WebView2
    // uses the machine-wide Evergreen runtime.
    if std::env::var_os("WEBVIEW2_BROWSER_EXECUTABLE_FOLDER").is_none() {
        if let Ok(exe) = std::env::current_exe() {
            if let Some(dir) = exe.parent() {
                for candidate in ["webview2", "Microsoft.WebView2.FixedVersionRuntime"] {
                    let path = dir.join(candidate);
                    if path.join("msedgewebview2.exe").is_file() {
                        std::env::set_var("WEBVIEW2_BROWSER_EXECUTABLE_FOLDER", &path);
                        break;
                    }
                    if let Ok(entries) = std::fs::read_dir(dir) {
                        for entry in entries.flatten() {
                            let p = entry.path();
                            if p.file_name().and_then(|s| s.to_str())
                                .map(|s| s.starts_with("Microsoft.WebView2.FixedVersionRuntime."))
                                .unwrap_or(false)
                                && p.join("msedgewebview2.exe").is_file()
                            {
                                std::env::set_var("WEBVIEW2_BROWSER_EXECUTABLE_FOLDER", &p);
                                break;
                            }
                        }
                    }
                }
            }
        }
    }
    std::env::set_var(
        "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS",
        "--force_high_performance_gpu --ignore-gpu-blocklist --enable-gpu-rasterization \
         --enable-zero-copy --enable-unsafe-swiftshader --autoplay-policy=no-user-gesture-required \
         --disable-background-timer-throttling --disable-renderer-backgrounding \
         --disable-features=CalculateNativeWinOcclusion",
    );
}

#[tauri::command]
fn toggle_fullscreen(window: tauri::Window) -> Result<(), String> {
    let current = window.is_fullscreen().map_err(|e| e.to_string())?;
    window.set_fullscreen(!current).map_err(|e| e.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(target_os = "windows")]
    configure_webview2();

    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![toggle_fullscreen])
        .run(tauri::generate_context!())
        .expect("error while running BLASTBOUND");
}
