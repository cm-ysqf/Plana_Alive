//! The call view is display-only. The panel always owns the microphone and chat engine.
use super::{authorize, hide_bubble, Runtime};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

#[derive(Default)]
pub struct Calls(Mutex<Option<(String, bool)>>);

pub fn active(app: &AppHandle) -> bool {
    app.state::<Calls>().0.lock().unwrap().is_some()
}

pub fn request_end(app: &AppHandle) {
    let session = app.state::<Calls>().0.lock().unwrap().clone();
    if let Some((id, _)) = session {
        let _ = app.emit_to("main", "voice-call-close", id);
    }
}

fn end_if_session(app: &AppHandle, session: &str) {
    let current = app.state::<Calls>().0.lock().unwrap().as_ref().is_some_and(|(id, _)| id == session);
    if current {
        let _ = app.emit_to("main", "voice-call-close", session);
    }
}

#[tauri::command]
pub async fn voice_call_minimized(app: AppHandle, window: WebviewWindow, session: String) -> Result<Option<bool>, String> {
    authorize(&window)?;
    let current = app.state::<Calls>().0.lock().unwrap().as_ref().is_some_and(|(id, _)| id == &session);
    if !current { return Ok(None); }
    let Some(popup) = app.get_webview_window("call") else { return Ok(None); };
    if popup.is_minimized().map_err(|e| e.to_string())? { return Ok(Some(true)); }
    Ok(popup.is_visible().map_err(|e| e.to_string())?.then_some(false))
}

fn watch_popup(popup: &WebviewWindow, id: &str) {
    let app = popup.app_handle().clone();
    let session = id.to_owned();
    popup.on_window_event(move |event| {
        if matches!(event, tauri::WindowEvent::Destroyed) {
            end_if_session(&app, &session);
        }
    });

    #[cfg(windows)] {
        use webview2_com::{ProcessFailedEventHandler, Microsoft::Web::WebView2::Win32::*};
        let app = popup.app_handle().clone();
        let session = id.to_owned();
        let _ = popup.with_webview(move |platform| unsafe {
            let Ok(core) = platform.controller().CoreWebView2() else { return; };
            let handler = ProcessFailedEventHandler::create(Box::new(move |_, args| {
                let Some(args) = args else { return Ok(()); };
                let mut kind = COREWEBVIEW2_PROCESS_FAILED_KIND(0);
                args.ProcessFailedKind(&mut kind)?;
                if kind == COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED ||
                    kind == COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED {
                    let app = app.clone();
                    let session = session.clone();
                    tauri::async_runtime::spawn(async move { end_if_session(&app, &session); });
                }
                Ok(())
            }));
            let mut token = 0;
            let _ = core.add_ProcessFailed(&handler, &mut token);
        });
    }
}

fn visible(app: &AppHandle, show: bool) -> Result<(), String> {
    if let Some(character) = app.get_webview_window("character") {
        if show { character.show() } else { character.hide() }.map_err(|e| e.to_string())?;
    }
    if !show {
        hide_bubble(app);
    }
    let _ = app.emit("character-visibility", show);
    Ok(())
}

// Size in logical pixels, leaving room for the taskbar on small / high-DPI screens.
#[derive(Debug, PartialEq)]
struct CallSize { width: f64, height: f64, min_width: f64, min_height: f64 }

fn fit_call_size(work_width: u32, work_height: u32, dpi: f64) -> CallSize {
    let scale = if dpi.is_finite() && dpi > 0. { dpi } else { 1. };
    let width = 414_f64.min((work_width as f64 / scale - 20.).max(1.));
    let height = 550_f64.min((work_height as f64 / scale - 20.).max(1.));
    CallSize { width, height, min_width: 286_f64.min(width), min_height: 346_f64.min(height) }
}

fn build(app: &AppHandle, panel: &WebviewWindow, session: &str) -> Result<WebviewWindow, String> {
    let monitor = panel.current_monitor().ok().flatten().or_else(|| app.primary_monitor().ok().flatten());
    let size = monitor.as_ref().map_or_else(|| fit_call_size(1920, 1040, 1.), |display| {
        let work = display.work_area();
        fit_call_size(work.size.width, work.size.height, display.scale_factor())
    });
    let popup = WebviewWindowBuilder::new(
        app,
        "call",
        WebviewUrl::App(format!("index.html#call-{session}").into()),
    )
    .title("和普拉娜通话")
    .inner_size(size.width, size.height)
    .min_inner_size(size.min_width, size.min_height)
    .center()
    .visible(false)
    .decorations(false)
    .transparent(true)
    .shadow(false)
    .always_on_top(true)
    .resizable(true)
    .maximizable(false)
    .minimizable(true)
    .skip_taskbar(false)
    .background_color(tauri::webview::Color(0, 0, 0, 0))
    .additional_browser_args("--autoplay-policy=no-user-gesture-required --disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows")
    .build().map_err(|e| e.to_string())?;
    if let Some(display) = monitor {
        let work = display.work_area();
        let dpi = display.scale_factor();
        let gap_x = (work.size.width as f64 - size.width * dpi).max(0.) * 0.5;
        let gap_y = (work.size.height as f64 - size.height * dpi).max(0.) * 0.5;
        let _ = popup.set_position(PhysicalPosition::new(work.position.x + gap_x.round() as i32,
            work.position.y + gap_y.round() as i32));
    }
    Ok(popup)
}

// Creating a WebView2 window must not block the main thread. The same async lock
// also serializes character visibility changes and delayed subtitle updates.
#[tauri::command]
pub async fn voice_call_surface(app: AppHandle, window: WebviewWindow, session: String, open: bool) -> Result<(), String> {
    authorize(&window)?;
    if session.is_empty() || session.len() > 64 || !session.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-') {
        return Err("无效的通话标识".into());
    }
    let runtime = app.state::<Runtime>();
    let _guard = runtime.character.lock().await;
    let calls = app.state::<Calls>();
    let prior = calls.0.lock().unwrap().clone();
    if !open {
        // A late close cannot dismiss the next call.
        if let Some((id, restore)) = prior {
            if id == session {
                *calls.0.lock().unwrap() = None;
                if let Some(popup) = app.get_webview_window("call") {
                    let _ = popup.hide();
                    let _ = popup.destroy();
                }
                visible(&app, restore)?;
            }
        }
        return Ok(());
    }
    if prior.is_some() {
        return Err("请稍候，正在结束上一通电话。".into());
    }
    let restore = app.get_webview_window("character").is_some_and(|w| w.is_visible().unwrap_or(false));
    let popup = build(&app, &window, &session)?;
    *calls.0.lock().unwrap() = Some((session.clone(), restore));
    watch_popup(&popup, &session);
    if let Err(e) = visible(&app, false).and_then(|_| popup.show().map_err(|e| e.to_string())) {
        *calls.0.lock().unwrap() = None;
        let _ = popup.destroy();
        let _ = visible(&app, restore);
        return Err(e);
    }
    Ok(())
}

// A renderer reload always tears down its microphone. Do not leave a stranded
// always-on-top view or an unshowable character when the main panel recovers.
pub fn panel_reloaded(app: &AppHandle) {
    let previous = app.state::<Calls>().0.lock().unwrap().take();
    if previous.is_some() {
        if let Some(popup) = app.get_webview_window("call") {
            let _ = popup.hide();
            let _ = popup.destroy();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn call_opens_in_active_monitor_work_area_and_minimum_never_exceeds_it() {
        assert_eq!(fit_call_size(1920, 1040, 1.), CallSize {width:414.,height:550.,min_width:286.,min_height:346.});
        assert_eq!(fit_call_size(1100, 720, 2.), CallSize {width:414.,height:340.,min_width:286.,min_height:340.});
        assert_eq!(fit_call_size(540, 480, 2.), CallSize {width:250.,height:220.,min_width:250.,min_height:220.});
        assert_eq!(fit_call_size(1920, 1040, 0.), fit_call_size(1920, 1040, 1.));
    }
}
