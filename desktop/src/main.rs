// PubMaxx for Business on macOS and Windows: one window on pubmaxxing.com/business.
//
// The page is the product. This shell adds what a browser tab cannot: it opens
// with the computer, stays ready, and says when a table request arrives. The
// page has no access to the machine. No capability is granted to it, and the
// only thing the shell reads is the page title, which leads with the number of
// requests waiting, as in "(2) PubMaxx for Business".
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod alert;

use std::sync::atomic::{AtomicI64, Ordering};

use tauri::{
    menu::{CheckMenuItem, Menu, MenuItem, Submenu},
    utils::config::BackgroundThrottlingPolicy,
    webview::NewWindowResponse,
    AppHandle, Manager, Url, UserAttentionType, WebviewUrl, WebviewWindow, WebviewWindowBuilder,
};
use tauri_plugin_autostart::{MacosLauncher, ManagerExt};
use tauri_plugin_opener::OpenerExt;

const PAGE: &str = "https://pubmaxxing.com/business";

/// How many requests the page last said were waiting.
struct Waiting(AtomicI64);

fn main() {
    let app = tauri::Builder::default();
    #[cfg(windows)]
    let app = app.plugin(tauri_plugin_notification::init());
    app.plugin(tauri_plugin_single_instance::init(|app, _, _| show(app)))
        .plugin(tauri_plugin_autostart::init(MacosLauncher::LaunchAgent, None))
        .plugin(tauri_plugin_opener::init())
        .manage(Waiting(AtomicI64::new(0)))
        .setup(|app| {
            let handle = app.handle().clone();
            start_with_computer_once(&handle);
            add_menu(&handle)?;
            open_window(&handle)?;
            alert::ask();
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("PubMaxx for Business could not start")
        .run(|_app, _event| {
            #[cfg(target_os = "macos")]
            match _event {
                // On a Mac, closing the window keeps the app running for alerts.
                tauri::RunEvent::WindowEvent {
                    label,
                    event: tauri::WindowEvent::CloseRequested { api, .. },
                    ..
                } => {
                    api.prevent_close();
                    if let Some(window) = _app.get_webview_window(&label) {
                        let _ = window.hide();
                    }
                }
                tauri::RunEvent::Reopen { .. } => show(_app),
                _ => {}
            }
        });
}

/// A debug build can open a local server instead. A released app cannot be pointed anywhere else.
fn page() -> String {
    let asked = if cfg!(debug_assertions) { std::env::var("PUBMAXX_BUSINESS_PAGE").ok() } else { None };
    asked.unwrap_or_else(|| PAGE.to_string())
}

fn open_window(app: &AppHandle) -> tauri::Result<()> {
    let page = page();
    let site: Url = page.parse().expect("the page address is a URL");
    let links = app.clone();
    let tabs = app.clone();
    // The first screen waits for a connection, then opens the address after the #.
    WebviewWindowBuilder::new(app, "main", WebviewUrl::App(format!("index.html#{page}").into()))
        .title("PubMaxx for Business")
        .inner_size(1100.0, 820.0)
        .min_inner_size(390.0, 600.0)
        .background_throttling(BackgroundThrottlingPolicy::Disabled)
        .on_navigation(move |url| {
            if stays_inside(url, &site) {
                return true;
            }
            open_outside(&links, url);
            false
        })
        .on_new_window(move |url, _| {
            open_outside(&tabs, &url);
            NewWindowResponse::Deny
        })
        .on_document_title_changed(|window, title| tell(&window, &title))
        .build()?;
    Ok(())
}

/// The shell's own first screen, and the site it opens.
fn stays_inside(url: &Url, site: &Url) -> bool {
    url.scheme() == "tauri"
        || url.scheme() == "about"
        || url.host_str() == Some("tauri.localhost")
        || (url.scheme() == site.scheme() && url.host_str() == site.host_str())
}

/// Email, phone and web links open in the computer's own apps. Nothing else does.
fn open_outside(app: &AppHandle, url: &Url) {
    if matches!(url.scheme(), "https" | "http" | "mailto" | "tel") {
        let _ = app.opener().open_url(url.as_str(), None::<&str>);
    }
}

fn waiting_in(title: &str) -> i64 {
    title
        .strip_prefix('(')
        .and_then(|rest| rest.split_once(')'))
        .and_then(|(count, _)| count.parse().ok())
        .unwrap_or(0)
}

fn tell(window: &WebviewWindow, title: &str) {
    let _ = window.set_title(title);
    let now = waiting_in(title);
    let before = window.state::<Waiting>().0.swap(now, Ordering::Relaxed);
    let _ = window.set_badge_count((now > 0).then_some(now));
    if now <= before || window.is_focused().unwrap_or(false) {
        return;
    }
    let _ = window.request_user_attention(Some(UserAttentionType::Critical));
    let body = if now == 1 {
        "1 is waiting for your answer.".to_string()
    } else {
        format!("{now} are waiting for your answer.")
    };
    alert::show(window.app_handle(), "Table request", &body);
}

fn show(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

/// The first launch turns this on. After that the menu decides, and we never turn it back on.
fn start_with_computer_once(app: &AppHandle) {
    if cfg!(debug_assertions) {
        return;
    }
    let Ok(folder) = app.path().app_config_dir() else { return };
    let marker = folder.join("start-with-computer-asked");
    if marker.exists() || std::fs::create_dir_all(&folder).is_err() {
        return;
    }
    if std::fs::write(&marker, "").is_ok() {
        let _ = app.autolaunch().enable();
    }
}

fn add_menu(app: &AppHandle) -> tauri::Result<()> {
    let on = app.autolaunch().is_enabled().unwrap_or(false);
    let start = CheckMenuItem::with_id(app, "start", "Open when this computer starts", true, on, None::<&str>)?;
    let menu = Menu::default(app)?;
    // The account page has no link back here.
    let home = MenuItem::with_id(app, "home", "Your pub", true, Some("CmdOrCtrl+1"))?;
    menu.append(&Submenu::with_items(app, "Go", true, &[&home])?)?;
    menu.append(&Submenu::with_items(app, "Settings", true, &[&start])?)?;
    app.set_menu(menu)?;
    app.on_menu_event(move |app, event| {
        if event.id() == "home" {
            if let (Some(window), Ok(url)) = (app.get_webview_window("main"), page().parse()) {
                let _ = window.navigate(url);
            }
        }
        if event.id() == "start" {
            let launcher = app.autolaunch();
            let _ = if launcher.is_enabled().unwrap_or(false) { launcher.disable() } else { launcher.enable() };
            let _ = start.set_checked(launcher.is_enabled().unwrap_or(false));
        }
    });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_site_opens_inside() {
        let site: Url = "https://pubmaxxing.com/business".parse().unwrap();
        let inside = |url: &str| stays_inside(&url.parse().unwrap(), &site);
        assert!(inside("https://pubmaxxing.com/login?mode=signin"));
        assert!(inside("tauri://localhost/index.html"));
        assert!(!inside("https://pubmaxxing.com.evil.test/business"));
        assert!(!inside("http://pubmaxxing.com/business"));
        assert!(!inside("mailto:sam@example.test"));
        assert!(!inside("file:///etc/passwd"));
    }

    #[test]
    fn the_title_says_how_many_wait() {
        assert_eq!(waiting_in("(2) PubMaxx for Business"), 2);
        assert_eq!(waiting_in("PubMaxx for Business"), 0);
        assert_eq!(waiting_in("(none) PubMaxx"), 0);
    }
}
