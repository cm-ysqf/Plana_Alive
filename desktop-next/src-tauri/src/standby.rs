use crate::*;

#[derive(Default)]
pub struct DockState {
    original: Option<tauri::PhysicalPosition<i32>>,
    suppress_until: Option<std::time::Instant>,
    dragging: bool,
}
impl DockState {
    pub fn active(&self) -> bool {
        self.original.is_some()
    }
    pub fn suppress_move(&self) -> bool {
        self.active()
            || self
                .suppress_until
                .is_some_and(|until| std::time::Instant::now() < until)
    }
}

#[derive(serde::Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Layout {
    pub size: f64,
    pub left: f64,
    pub top: f64,
    pub width: f64,
    pub height: f64,
}

// These anchors come from the supplied 1024px pose's opaque sleeve silhouette.
// Align the sleeves, not the transparent image's bottom padding, to the shelf.
fn layout(width: f64, height: f64, requested_size: f64) -> Layout {
    let size = requested_size
        .min((width - 40.).max(1.))
        .min((height - 40.).max(1.));
    let window = (size + 40.).min(width).min(height);
    Layout {
        size,
        left: window - 12. - size * (984. / 1024.),
        top: window - size * (936. / 1024.),
        width: window,
        height: window,
    }
}

// Positions are relative to the available travel, so screen edges stay aligned
// across DPI changes and work areas with a top/left taskbar or negative origin.
fn axis_position(origin: i32, available: u32, window: u32, percent: f64) -> i32 {
    origin + ((available.saturating_sub(window)) as f64 * percent.clamp(0., 100.) / 100.).round() as i32
}
fn axis_percent(origin: i32, available: u32, window: u32, position: i32) -> f64 {
    let travel = available.saturating_sub(window);
    if travel == 0 { return 0.; }
    (((position as f64 - origin as f64) / travel as f64 * 10000.).round() / 100.).clamp(0., 100.)
}

#[tauri::command]
pub fn character_standby_layout(
    app: tauri::AppHandle,
    window: WebviewWindow,
    active: bool,
) -> Result<Option<Layout>, String> {
    if window.label() != "character" {
        return Err("仅允许角色窗口更新小憩位置".into());
    }
    let runtime = app.state::<Runtime>();
    if !active {
        let original = {
            let mut state = runtime.standby.lock().map_err(|_| "小憩位置状态异常")?;
            let original = state.original;
            if original.is_some() {
                state.suppress_until = Some(std::time::Instant::now() + Duration::from_secs(1));
            }
            original
        };
        if let Some(position) = original {
            let settings = runtime.settings.lock().unwrap().clone();
            window
                .set_size(tauri::LogicalSize::new(
                    settings["width"].as_f64().unwrap_or(420.),
                    settings["height"].as_f64().unwrap_or(640.),
                ))
                .map_err(|e| e.to_string())?;
            window.set_position(position).map_err(|e| e.to_string())?;
            // Keep the snapshot if a native restore fails, so a retry can recover.
            runtime
                .standby
                .lock()
                .map_err(|_| "小憩位置状态异常")?
                .original = None;
        }
        return Ok(None);
    }
    let monitor = window
        .current_monitor()
        .map_err(|e| e.to_string())?
        .or(window.primary_monitor().map_err(|e| e.to_string())?)
        .ok_or("无法获取小憩所在屏幕")?;
    let scale = monitor.scale_factor();
    let area = monitor.work_area();
    let settings = runtime.settings.lock().unwrap().clone();
    let plan = layout(
        area.size.width as f64 / scale,
        area.size.height as f64 / scale,
        settings["standbySize"].as_f64().unwrap_or(280.),
    );
    let position = window.outer_position().map_err(|e| e.to_string())?;
    {
        let mut state = runtime.standby.lock().map_err(|_| "小憩位置状态异常")?;
        if state.original.is_none() {
            state.original = Some(position);
            runtime.position_revision.fetch_add(1, Ordering::AcqRel);
        }
        if state.dragging { return Ok(Some(plan)); }
    }
    let size = tauri::PhysicalSize::new(
        (plan.width * scale).round() as u32,
        (plan.height * scale).round() as u32,
    );
    let target = tauri::PhysicalPosition::new(
        axis_position(area.position.x, area.size.width, size.width, settings["standbyX"].as_f64().unwrap_or(100.)),
        axis_position(area.position.y, area.size.height, size.height, settings["standbyY"].as_f64().unwrap_or(100.)),
    );
    if window.inner_size().map_err(|e| e.to_string())? != size {
        window.set_size(size).map_err(|e| e.to_string())?;
    }
    if position != target {
        window.set_position(target).map_err(|e| e.to_string())?;
    }
    Ok(Some(plan))
}

#[tauri::command]
pub async fn character_standby_drag(app: tauri::AppHandle, window: WebviewWindow) -> Result<(), String> {
    if window.label() != "character" { return Err("仅允许角色窗口移动小憩位置".into()); }
    let runtime = app.state::<Runtime>();
    if runtime.settings.lock().unwrap()["windowLocked"] == true { return Ok(()); }
    {
        let mut state = runtime.standby.lock().map_err(|_| "小憩位置状态异常")?;
        if !state.active() || state.dragging { return Ok(()); }
        state.dragging = true;
    }
    struct FinishDrag(tauri::AppHandle);
    impl Drop for FinishDrag {
        fn drop(&mut self) { self.0.state::<Runtime>().standby.lock().unwrap().dragging = false; }
    }
    let _finish = FinishDrag(app.clone());
    window.start_dragging().map_err(|e| e.to_string())?;
    // The native drag loop consumes pointerup; wait for the actual button release
    // instead of relying on the webview receiving that event.
    #[cfg(windows)]
    {
        use windows_sys::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON};
        let deadline = std::time::Instant::now() + Duration::from_secs(300);
        loop {
            tokio::time::sleep(Duration::from_millis(30)).await;
            if !runtime.standby.lock().unwrap().active() { return Ok(()); }
            if unsafe { GetAsyncKeyState(VK_LBUTTON as i32) } >= 0 { break; }
            if std::time::Instant::now() >= deadline { return Err("拖动超时，请重试".into()); }
        }
    }
    if !runtime.standby.lock().unwrap().active() { return Ok(()); }
    let monitor = window.current_monitor().map_err(|e| e.to_string())?.ok_or("无法获取小憩所在屏幕")?;
    let area = monitor.work_area();
    let position = window.outer_position().map_err(|e| e.to_string())?;
    let size = window.inner_size().map_err(|e| e.to_string())?;
    persist_settings_with(&app, &runtime, false, |previous| validate(&json!({
        "standbyX": axis_percent(area.position.x, area.size.width, size.width, position.x),
        "standbyY": axis_percent(area.position.y, area.size.height, size.height, position.y),
    }), previous))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn sleeves_rest_exactly_on_work_area_bottom_with_right_margin() {
        for (width, height, scale) in [
            (1920., 1040., 1.),
            (2560., 1400., 1.5),
            (1920., 1000., 2.),
            (1280., 984., 1.),
        ] {
            let p = layout(width / scale, height / scale, 280.);
            assert_eq!(p.size, 280.);
            assert!((p.top + p.size * 936. / 1024. - p.height).abs() < 0.001);
            assert!((p.width - (p.left + p.size * 984. / 1024.) - 12.).abs() < 0.001);
            assert!(p.left >= 0. && p.top >= 0.);
        }
    }
    #[test]
    fn small_work_area_scales_pose_without_clipping_its_opaque_sleeves() {
        let p = layout(260., 340., 280.);
        assert_eq!(p.size, 220.);
        assert!(p.width <= 260. && p.height <= 340.);
        assert!((p.top + p.size * 936. / 1024. - p.height).abs() < 0.001);
    }

    #[test]
    fn custom_size_preserves_sleeve_alignment_and_fits_work_area() {
        for requested in [100., 420., 1200.] {
            let p = layout(1920., 1040., requested);
            assert_eq!(p.size, requested.min(1000.));
            assert!((p.top + p.size * 936. / 1024. - p.height).abs() < 0.001);
            assert!(p.width <= 1920. && p.height <= 1040.);
        }
    }
    #[test]
    fn relative_positions_round_trip_on_offset_monitors_and_clamp() {
        for (origin, available, window) in [(-1920, 1920, 320), (64, 1440, 600), (0, 320, 320)] {
            for percent in [0., 25., 50., 100.] {
                let position = axis_position(origin, available, window, percent);
                assert!(position >= origin && position <= origin + (available - window) as i32);
                let restored = axis_percent(origin, available, window, position);
                if available > window { assert!((restored - percent).abs() < 0.1); }
            }
        }
        assert_eq!(axis_percent(-1920, 1920, 320, -2500), 0.);
        assert_eq!(axis_percent(-1920, 1920, 320, 500), 100.);
    }
}
