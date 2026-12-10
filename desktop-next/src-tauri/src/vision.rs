use crate::*;
use failure::Failure as F;
// Some windows reject PW_RENDERFULLCONTENT but support ordinary WM_PRINT.
// Both attempts address the same HWND; never fall back to desktop pixels.
#[cfg(windows)]
fn render_pixels(mut render: impl FnMut(u32) -> Option<Vec<u8>>) -> Result<(Vec<u8>, &'static str), F> {
    let mut rendered = false;
    for (flags, method) in [(2, "print_window_full"), (0, "print_window_compatible")] {
        if let Some(bytes) = render(flags).filter(|bytes| !bytes.is_empty()) {
            rendered = true;
            let (mut min, mut max) = (255u8, 0u8);
            for pixel in bytes.chunks_exact(4) {
                for &channel in &pixel[..3] { min = min.min(channel); max = max.max(channel); }
            }
            if max.saturating_sub(min) >= 8 { return Ok((bytes, method)); }
        }
    }
    Err(F::new(if rendered { "CAPTURE_BLANK" } else { "CAPTURE_PRINT_FAILED" }))
}
#[cfg(windows)]
pub fn capture(handle: isize) -> Result<Value, F> {
    use windows_sys::Win32::{
        Foundation::RECT, Graphics::Gdi::*, Storage::Xps::PrintWindow, UI::WindowsAndMessaging::*,
    };
    unsafe {
        let hwnd = handle as windows_sys::Win32::Foundation::HWND;
        if hwnd.is_null()
            || IsWindow(hwnd) == 0
            || IsIconic(hwnd) != 0
            || IsHungAppWindow(hwnd) != 0
        {
            return Err(F::new("CAPTURE_WINDOW_UNAVAILABLE"));
        }
        let mut rect: RECT = std::mem::zeroed();
        if GetWindowRect(hwnd, &mut rect) == 0 {
            return Err(F::new("CAPTURE_BOUNDS_FAILED"));
        }
        let width = rect.right - rect.left;
        let height = rect.bottom - rect.top;
        if width < 16
            || height < 16
            || width > 8192
            || height > 8192
            || width as i64 * height as i64 > 18000000
        {
            return Err(F::new("CAPTURE_SIZE_INVALID"));
        }
        let source = GetWindowDC(hwnd);
        if source.is_null() {
            return Err(F::new("CAPTURE_DC_FAILED"));
        }
        let target = CreateCompatibleDC(source);
        if target.is_null() {
            ReleaseDC(hwnd, source);
            return Err(F::new("CAPTURE_BUFFER_FAILED"));
        }
        let mut info: BITMAPINFO = std::mem::zeroed();
        info.bmiHeader.biSize = std::mem::size_of::<BITMAPINFOHEADER>() as u32;
        info.bmiHeader.biWidth = width;
        info.bmiHeader.biHeight = -height;
        info.bmiHeader.biPlanes = 1;
        info.bmiHeader.biBitCount = 32;
        info.bmiHeader.biCompression = BI_RGB;
        let mut pixels = std::ptr::null_mut();
        let bitmap = CreateDIBSection(
            target,
            &info,
            DIB_RGB_COLORS,
            &mut pixels,
            std::ptr::null_mut(),
            0,
        );
        if bitmap.is_null() {
            DeleteDC(target);
            ReleaseDC(hwnd, source);
            return Err(F::new("CAPTURE_BUFFER_FAILED"));
        }
        let previous = SelectObject(target, bitmap);
        let length = (width * height * 4) as usize;
        let rendered = render_pixels(|flags| {
            std::ptr::write_bytes(pixels as *mut u8, 0, length);
            if PrintWindow(hwnd, target, flags) == 0 { return None; }
            Some(std::slice::from_raw_parts(pixels as *const u8, length).to_vec())
        });
        SelectObject(target, previous);
        DeleteObject(bitmap);
        DeleteDC(target);
        ReleaseDC(hwnd, source);
        let (mut bytes, method) = rendered?;
        for pixel in bytes.chunks_exact_mut(4) {
            pixel.swap(0, 2);
            pixel[3] = 255;
        }
        let image =
            image::RgbaImage::from_raw(width as u32, height as u32, bytes).ok_or_else(||F::new("CAPTURE_FORMAT_INVALID"))?;
        let image = image::DynamicImage::ImageRgba8(image)
            .resize(960, 720, image::imageops::FilterType::Triangle)
            .to_rgb8();
        let min = image.as_raw().iter().min().copied().unwrap_or(0);
        let max = image.as_raw().iter().max().copied().unwrap_or(0);
        if max.saturating_sub(min) < 8 {
            return Err(F::new("CAPTURE_BLANK"));
        }
        let mut jpeg = Vec::new();
        image::codecs::jpeg::JpegEncoder::new_with_quality(&mut jpeg, 65)
            .encode_image(&image)
            .map_err(|_|F::new("CAPTURE_ENCODE_FAILED"))?;
        if jpeg.len() > 500000 {
            return Err(F::new("CAPTURE_TOO_LARGE"));
        }
        Ok(
            json!({"image":format!("data:image/jpeg;base64,{}",STANDARD.encode(&jpeg)),"at":system::now(),"width":image.width(),"height":image.height(),"captureMethod":method,"digest":ring::digest::digest(&ring::digest::SHA256,&jpeg).as_ref().iter().map(|b|format!("{b:02x}")).collect::<String>()}),
        )
    }
}
#[cfg(not(windows))]
pub fn capture(_: isize) -> Result<Value, F> {
    Err(F::new("CAPTURE_UNSUPPORTED"))
}
#[tauri::command]
pub async fn capture_window(
    window: WebviewWindow,
    state: State<'_, Runtime>,
    background: Option<bool>,
    automatic_chat: Option<bool>,
) -> Result<Value, F> {
    authorize(&window).map_err(|_|F::new("NATIVE_UNAUTHORIZED"))?;
    {
        let s = state.settings.lock().unwrap();
        if !s["agentEnabled"].as_bool().unwrap_or(false)
            || !s["awarenessEnabled"].as_bool().unwrap_or(false)
            || !s["visionEnabled"].as_bool().unwrap_or(false)
        {
            return Err(F::new("CAPTURE_DISABLED"));
        }
    }
    // Use the target selected by desktop_context, not whichever window gained
    // focus while the user answered its consent dialog.
    let (handle, observation) = {
        let current = state.observation.lock().unwrap();
        let selected = current.as_ref()
            .filter(|o| system::now().saturating_sub(o.value["at"].as_u64().unwrap_or(0)) < 300000)
            .ok_or_else(||F::new("CAPTURE_NO_TARGET"))?;
        (selected.handle, selected.value.clone())
    };
    let background=background.unwrap_or(false);
    let automatic_chat=!background&&automatic_chat.unwrap_or(false);
    let destination=provider::vision_destination(&state.vision.lock().unwrap())
        .ok_or_else(||F::new("PROVIDER_URL_INVALID"))?;
    let mut remembered={
        let settings=state.settings.lock().unwrap();
        if background&&!privacy::background_allowed(&settings,true){return Err(F::new("CAPTURE_DISABLED"))}
        privacy::remembered_vision_allowed(&settings,&destination,automatic_chat,background)
    };
    if !background&&!remembered {
        let operation="截取并上传当前窗口画面";
        let details=format!("目标窗口：{} · {}。截图中可见的聊天、账户、文件和图片将发送给视觉 API。请先遮蔽不想上传的内容；仅捕获已选定的窗口。",observation["app"].as_str().unwrap_or(""),observation["title"].as_str().unwrap_or(""));
        let consent=if automatic_chat {
            privacy::confirm_chat_vision(&window,&state,operation,&details,&destination).await
        }else{
            privacy::confirm(&window,&state,operation,&details).await.map(|_|false)
        };
        let remember=consent.map_err(|error|F::new(if matches!(error,privacy::ConsentFailure::Denied){"CAPTURE_CONSENT_DENIED"}else{"CAPTURE_CONSENT_FAILED"}))?;
        if remember {
            {
                let service=state.vision.lock().unwrap();
                if provider::vision_destination(&service).as_deref()!=Some(destination.as_str()){return Err(F::new("VISION_DESTINATION_CHANGED"))}
                // Keep the destination check and write atomic with respect to save_vision.
                write_settings_with(&state,false,|previous|{
                    if previous["agentEnabled"]!=true||previous["awarenessEnabled"]!=true||previous["visionEnabled"]!=true{
                        return Err("窗口画面感知已关闭".into())
                    }
                    validate(&json!({"rememberChatVisionEndpoint":destination}),previous)
                }).map_err(|_|F::new("CAPTURE_CONSENT_FAILED"))?;
            }
            notify_settings_changed(window.app_handle(),&state).map_err(|_|F::new("CAPTURE_CONSENT_FAILED"))?;
            remembered=true;
        }
    }
    if provider::vision_destination(&state.vision.lock().unwrap()).as_deref()!=Some(destination.as_str()){
        return Err(F::new("VISION_DESTINATION_CHANGED"))
    }
    {
        let current=state.settings.lock().unwrap();
        if current["agentEnabled"]!=true||current["awarenessEnabled"]!=true||current["visionEnabled"]!=true
            || (background&&!privacy::background_allowed(&current,true))
            || (remembered&&!privacy::remembered_vision_allowed(&current,&destination,automatic_chat,background)){
            return Err(F::new("CAPTURE_DISABLED"))
        }
    }
    static BUSY: AtomicBool = AtomicBool::new(false);
    if BUSY.swap(true, Ordering::AcqRel) {
        return Err(F::new("CAPTURE_BUSY"));
    }
    let task = tauri::async_runtime::spawn_blocking(move || {
        struct Reset;
        impl Drop for Reset {
            fn drop(&mut self) {
                BUSY.store(false, Ordering::Release);
            }
        }
        let _reset = Reset;
        let mut frame = capture(handle)?;
        frame["window"] = observation;
        frame["visionDestination"] = json!(destination);
        frame["rememberedVisionConsent"] = json!(remembered);
        Ok::<_, F>(frame)
    });
    tokio::time::timeout(Duration::from_secs(6), task)
        .await
        .map_err(|_|F::new("CAPTURE_TIMEOUT"))?
        .map_err(|_|F::new("CAPTURE_TASK_FAILED"))?
}

#[cfg(all(test,windows))]
mod tests {
    use super::*;
    #[test]
    fn retries_standard_print_for_failed_or_blank_full_content() {
        for first in [None, Some(vec![0, 0, 0, 255])] {
            let mut attempts = Vec::new();
            let (bytes, method) = render_pixels(|flags| {
                attempts.push(flags);
                if flags == 2 { first.clone() } else { Some(vec![0, 0, 255, 0]) }
            }).unwrap();
            assert_eq!(attempts, [2, 0]);
            assert_eq!(method, "print_window_compatible");
            assert_eq!(bytes, [0, 0, 255, 0]);
        }
        assert_eq!(render_pixels(|_| None).unwrap_err().code, "CAPTURE_PRINT_FAILED");
        assert_eq!(render_pixels(|_| Some(vec![0, 0, 0, 255])).unwrap_err().code, "CAPTURE_BLANK");
    }
    #[test]
    fn captures_an_owned_test_window_without_reading_the_desktop() {
        use windows_sys::Win32::{Foundation::*, Graphics::Gdi::*, UI::WindowsAndMessaging::*};
        unsafe extern "system" fn draw(hwnd: HWND, message: u32, w: WPARAM, l: LPARAM) -> LRESULT {
            if message == WM_PRINT || message == WM_PRINTCLIENT || message == WM_PAINT {
                let mut paint: PAINTSTRUCT = std::mem::zeroed();
                let dc = if message == WM_PAINT { BeginPaint(hwnd, &mut paint) } else { w as HDC };
                let red = CreateSolidBrush(0x0000ff);
                let blue = CreateSolidBrush(0xff0000);
                FillRect(dc, &RECT { left:0, top:0, right:80, bottom:120 }, red);
                FillRect(dc, &RECT { left:80, top:0, right:160, bottom:120 }, blue);
                DeleteObject(red); DeleteObject(blue);
                if message == WM_PAINT { EndPaint(hwnd, &paint); }
                return 1;
            }
            DefWindowProcW(hwnd, message, w, l)
        }
        unsafe {
            let name: Vec<u16> = "PlanaCaptureRegression\0".encode_utf16().collect();
            let mut class: WNDCLASSW = std::mem::zeroed();
            class.lpfnWndProc = Some(draw); class.lpszClassName = name.as_ptr();
            assert_ne!(RegisterClassW(&class), 0);
            let hwnd = CreateWindowExW(0, name.as_ptr(), name.as_ptr(), WS_POPUP, -32000, -32000, 160, 120,
                std::ptr::null_mut(), std::ptr::null_mut(), std::ptr::null_mut(), std::ptr::null());
            assert!(!hwnd.is_null());
            ShowWindow(hwnd, SW_SHOWNOACTIVATE); UpdateWindow(hwnd);
            let result = capture(hwnd as isize);
            DestroyWindow(hwnd); UnregisterClassW(name.as_ptr(), std::ptr::null_mut());
            let frame = result.unwrap();
            let jpeg = STANDARD.decode(frame["image"].as_str().unwrap().split(',').nth(1).unwrap()).unwrap();
            let image = image::load_from_memory(&jpeg).unwrap().to_rgb8();
            let left = image.get_pixel(image.width()/4, image.height()/2);
            let right = image.get_pixel(image.width()*3/4, image.height()/2);
            assert!(left[0] > 200 && left[2] < 30);
            assert!(right[2] > 200 && right[0] < 30);
        }
    }
    #[test]
    fn missing_window_has_a_target_failure_code() {
        assert_eq!(capture(0).unwrap_err().code,"CAPTURE_WINDOW_UNAVAILABLE");
    }
}
