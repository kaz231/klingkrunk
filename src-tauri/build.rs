fn main() {
    #[cfg(target_os = "macos")]
    {
        println!("cargo:rerun-if-changed=src/macos_notifications.m");
        println!("cargo:rerun-if-changed=src/macos_sleep.m");
        println!("cargo:rerun-if-changed=src/macos_titlebar.m");
        let deployment_target = match std::env::var("MACOSX_DEPLOYMENT_TARGET") {
            Ok(v) if v.starts_with("10.") => "11.0".to_string(),
            Ok(v) if !v.is_empty() => v,
            _ => "11.0".to_string(),
        };
        cc::Build::new()
            .file("src/macos_notifications.m")
            .file("src/macos_sleep.m")
            .file("src/macos_titlebar.m")
            .flag("-fobjc-arc")
            .flag(format!("-mmacosx-version-min={deployment_target}"))
            .compile("macos_notifications");
        println!("cargo:rustc-link-lib=framework=UserNotifications");
        println!("cargo:rustc-link-lib=framework=Foundation");
        println!("cargo:rustc-link-lib=framework=AppKit");
        println!("cargo:rustc-link-lib=framework=IOKit");
    }

    tauri_build::build();
}
