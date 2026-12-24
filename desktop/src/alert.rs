// The system alert for a new table request.
//
// macOS goes through UserNotifications directly. The Tauri plugin still uses the
// older NSUserNotification, which Apple has deprecated and which showed nothing
// when we tried it on macOS 27.

#[cfg(windows)]
pub fn ask() {}

#[cfg(windows)]
pub fn show(app: &tauri::AppHandle, title: &str, body: &str) {
    use tauri_plugin_notification::NotificationExt;
    let _ = app.notification().builder().title(title).body(body).show();
}

#[cfg(target_os = "macos")]
mod mac {
    use block2::RcBlock;
    use objc2::{rc::Retained, runtime::Bool};
    use objc2_foundation::{NSBundle, NSError, NSString, NSUUID};
    use objc2_user_notifications::{
        UNAuthorizationOptions, UNMutableNotificationContent, UNNotificationRequest, UNNotificationSound,
        UNUserNotificationCenter,
    };

    /// `cargo run` has no app bundle, and macOS stops a bare program that asks for the centre.
    fn centre() -> Option<Retained<UNUserNotificationCenter>> {
        NSBundle::mainBundle().bundleIdentifier()?;
        Some(UNUserNotificationCenter::currentNotificationCenter())
    }

    /// macOS asks the person once and remembers the answer.
    pub fn ask() {
        let Some(centre) = centre() else { return };
        let options = UNAuthorizationOptions::Alert | UNAuthorizationOptions::Sound | UNAuthorizationOptions::Badge;
        let done = RcBlock::new(|_: Bool, _: *mut NSError| {});
        centre.requestAuthorizationWithOptions_completionHandler(options, &done);
    }

    pub fn show(_app: &tauri::AppHandle, title: &str, body: &str) {
        let Some(centre) = centre() else { return };
        let content = UNMutableNotificationContent::new();
        content.setTitle(&NSString::from_str(title));
        content.setBody(&NSString::from_str(body));
        content.setSound(Some(&UNNotificationSound::defaultSound()));
        let request = UNNotificationRequest::requestWithIdentifier_content_trigger(
            &NSUUID::new().UUIDString(),
            &content,
            None,
        );
        centre.addNotificationRequest_withCompletionHandler(&request, None);
    }
}

#[cfg(target_os = "macos")]
pub use mac::{ask, show};
