use crate::*;
use std::process::{Command, Stdio};
use std::time::{Instant, SystemTime, UNIX_EPOCH};
pub fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}
pub fn hidden(command: &mut Command) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
}
pub fn query(script: &str) -> Result<Value, String> {
    let prefix = "$ErrorActionPreference='Stop';[Console]::OutputEncoding=[Text.Encoding]::UTF8;";
    let encoded: Vec<u8> = format!("{prefix}{script}")
        .encode_utf16()
        .flat_map(u16::to_le_bytes)
        .collect();
    let mut command = Command::new("powershell.exe");
    command
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-EncodedCommand",
            &STANDARD.encode(encoded),
        ])
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    hidden(&mut command);
    let mut child = command.spawn().map_err(|_| "无法启动系统查询")?;
    let stdout = child.stdout.take().ok_or("系统查询不可读")?;
    // Drain concurrently to avoid a full pipe deadlocking the timeout loop.
    let reader = std::thread::spawn(move || {
        use std::io::Read;
        let mut bytes = Vec::new();
        let _ = stdout.take(256 * 1024).read_to_end(&mut bytes);
        bytes
    });
    let start = Instant::now();
    loop {
        if let Some(status) = child.try_wait().map_err(|_| "系统查询失败")? {
            if !status.success() {
                let _ = reader.join();
                return Err("系统查询不可用".into());
            }
            break;
        }
        if start.elapsed() > Duration::from_secs(7) {
            let _ = child.kill();
            let _ = child.wait();
            let _ = reader.join();
            return Err("系统查询超时".into());
        }
        std::thread::sleep(Duration::from_millis(30));
    }
    let bytes = reader.join().map_err(|_| "系统查询中断")?;
    let text = String::from_utf8_lossy(&bytes);
    serde_json::from_str(text.trim_start_matches('\u{feff}').trim())
        .map_err(|_| "系统查询结果无效".into())
}
pub fn redact(text: &str) -> String {
    let mut text = text.to_string();
    for pattern in [
        r"(?i)\b(?:sk-[a-z0-9_-]{8,}|Bearer\s+\S+|(?:api[_-]?key|token|password|密码|口令)\s*[:=：]\s*\S+)",
        r"https?://\S+",
        r"\b1[3-9][0-9]{9}\b",
        r"\b[0-9]{17}[0-9Xx]\b",
        r"(?i)[A-Z]:\\Users\\[^\\\s]+",
        r"(?i)\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b",
    ] {
        text = regex::Regex::new(pattern)
            .unwrap()
            .replace_all(&text, "[已隐藏]")
            .into_owned();
    }
    text.chars()
        .filter(|c| !c.is_control() || *c == '\n')
        .take(6000)
        .collect()
}
fn private(title: &str) -> bool {
    regex::Regex::new(r"(?i)password|1password|keepass|bitwarden|credential|incognito|inprivate|private browsing|隐私|无痕|隐身|密码|验证码|支付|网银|银行|口令|登录|sign.?in|log.?in").unwrap().is_match(title)
}
pub struct Observation {
    pub handle: isize,
    pub pid: u32,
    pub value: Value,
}
#[cfg(windows)]
pub fn foreground() -> Option<Observation> {
    use windows_sys::Win32::{
        Foundation::*,
        Graphics::Gdi::*,
        System::{StationsAndDesktops::*, SystemInformation::*, Threading::*},
        UI::{Input::KeyboardAndMouse::*, WindowsAndMessaging::*},
    };
    unsafe {
        let desktop = OpenInputDesktop(0, 0, DESKTOP_READOBJECTS);
        if desktop.is_null() {
            return None;
        }
        CloseDesktop(desktop);
        let mut hwnd = GetForegroundWindow();
        if hwnd.is_null() {
            return None;
        }
        let mut pid = 0;
        GetWindowThreadProcessId(hwnd, &mut pid);
        if pid == std::process::id() {
            // The input panel owns focus when a message is sent. Select the
            // nearest external application beneath it, only during this read.
            // Reading its contents still requires the explicit consent below.
            let mut selected = false;
            for _ in 0..256 {
                hwnd = GetWindow(hwnd, GW_HWNDNEXT);
                if hwnd.is_null() { return None; }
                GetWindowThreadProcessId(hwnd, &mut pid);
                if pid != std::process::id() && IsWindowVisible(hwnd) != 0
                    && IsIconic(hwnd) == 0 && GetWindowTextLengthW(hwnd) > 0 {
                    selected = true;
                    break;
                }
            }
            if !selected { return None; }
        }
        let mut title = [0u16; 512];
        let len = GetWindowTextW(hwnd, title.as_mut_ptr(), 512);
        let title = String::from_utf16_lossy(&title[..len.max(0) as usize]);
        let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        let mut name = [0u16; 1024];
        let mut length = 1024;
        let app = if !process.is_null() {
            let ok = QueryFullProcessImageNameW(process, 0, name.as_mut_ptr(), &mut length);
            CloseHandle(process);
            if ok != 0 {
                std::path::Path::new(&String::from_utf16_lossy(&name[..length as usize]))
                    .file_stem()
                    .unwrap_or_default()
                    .to_string_lossy()
                    .to_string()
            } else {
                String::new()
            }
        } else {
            String::new()
        };
        if app.is_empty() || private(&format!("{app} {title}")) {
            return None;
        }
        let mut info: MONITORINFO = std::mem::zeroed();
        info.cbSize = std::mem::size_of::<MONITORINFO>() as u32;
        let mut rect: RECT = std::mem::zeroed();
        let fullscreen = GetWindowRect(hwnd, &mut rect) != 0
            && GetMonitorInfoW(MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST), &mut info) != 0
            && rect.left <= info.rcMonitor.left
            && rect.top <= info.rcMonitor.top
            && rect.right >= info.rcMonitor.right
            && rect.bottom >= info.rcMonitor.bottom;
        let mut idle = LASTINPUTINFO {
            cbSize: std::mem::size_of::<LASTINPUTINFO>() as u32,
            dwTime: 0,
        };
        GetLastInputInfo(&mut idle);
        Some(Observation {
            handle: hwnd as isize,
            pid,
            value: json!({"app":app.chars().take(80).collect::<String>(),"title":redact(&title).chars().take(240).collect::<String>(),"fullscreen":fullscreen,"idleSeconds":(GetTickCount().wrapping_sub(idle.dwTime)/1000).min(86400),"at":now()}),
        })
    }
}
#[cfg(not(windows))]
pub fn foreground() -> Option<Observation> {
    None
}
#[tauri::command]
pub async fn desktop_context(
    window: WebviewWindow,
    state: State<'_, Runtime>,
    read_text: bool,
    background: Option<bool>,
    automatic_chat: Option<bool>,
) -> Result<Value, String> {
    authorize(&window)?;
    let settings = state.settings.lock().unwrap().clone();
    if !settings["agentEnabled"].as_bool().unwrap_or(false)
        || !settings["awarenessEnabled"].as_bool().unwrap_or(false)
    {
        *state.observation.lock().unwrap() = None;
        return Ok(Value::Null);
    }
    let background=background.unwrap_or(false);
    let automatic_chat=!background&&automatic_chat.unwrap_or(false);
    if !read_text {return Ok(Value::Null)}
    let sample=foreground();
    if sample.is_none()&&!own_foreground(){*state.observation.lock().unwrap()=None;return Ok(Value::Null)}
    if let Some(sample)=sample{*state.observation.lock().unwrap()=Some(sample);}
    let (handle,pid,mut value)=match state.observation.lock().unwrap().as_ref(){
        Some(o) if now().saturating_sub(o.value["at"].as_u64().unwrap_or(0))<300000=>(o.handle,o.pid,o.value.clone()),
        _=>return Ok(Value::Null)
    };
    if background&&!privacy::background_allowed(&settings,false){return Err("后台环境感知授权已关闭".into())}
    let remembered=privacy::remembered_chat_allowed(&settings,automatic_chat,background);
    if !background&&!remembered {
        let operation="读取当前窗口信息与可见文字";
        let details=format!("目标窗口：{} · {}。包含应用名称、窗口标题，以及启用后可读的正文。",value["app"].as_str().unwrap_or(""),value["title"].as_str().unwrap_or(""));
        if automatic_chat {
            if privacy::confirm_chat_awareness(&window,&state,operation,&details).await?{
                persist_settings_with(window.app_handle(),&state,false,|previous|{
                    if previous["agentEnabled"]!=true||previous["awarenessEnabled"]!=true{return Err("本机感知已关闭".into())}
                    validate(&json!({"rememberChatAwarenessConsent":true}),previous)
                }).map_err(|e|format!("无法保存聊天自动读取授权：{e}"))?;
            }
        } else {
            privacy::confirm(&window,&state,operation,&details).await?;
        }
    }
    let read_visible_text={
        let current=state.settings.lock().unwrap();
        if current["agentEnabled"]!=true||current["awarenessEnabled"]!=true{return Err("本机感知已关闭".into())}
        if remembered&&!privacy::remembered_chat_allowed(&current,automatic_chat,background){return Err("聊天自动读取授权已关闭".into())}
        settings["windowTextEnabled"]==true&&current["windowTextEnabled"]==true
    };
    if read_visible_text {
        let script = include_str!("window-text.ps1")
            .replace("__WINDOW_HANDLE__", &handle.to_string())
            .replace("__PROCESS_ID__", &pid.to_string());
        let text = tauri::async_runtime::spawn_blocking(move || query(&script))
            .await
            .ok()
            .and_then(Result::ok);
        if let Some(text) = text {
            let clean = redact(text["text"].as_str().unwrap_or(""));
            value["content"] = json!({"status":if clean.is_empty(){"unavailable"}else{"readable"},"text":clean,"truncated":text["truncated"].as_bool().unwrap_or(false),"source":"windows-accessibility","at":now()});
        } else {
            value["content"] = json!({"status":"unavailable","text":"","truncated":false,"source":"windows-accessibility","at":now()});
        }
    }
    Ok(value)
}
fn wide(text: &str) -> Vec<u16> {
    text.encode_utf16().chain(Some(0)).collect()
}
pub fn open(target: &str) -> Result<(), String> {
    #[cfg(windows)]
    unsafe {
        use windows_sys::Win32::UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL};
        let result = ShellExecuteW(
            std::ptr::null_mut(),
            wide("open").as_ptr(),
            wide(target).as_ptr(),
            std::ptr::null(),
            std::ptr::null(),
            SW_SHOWNORMAL,
        );
        if result as isize <= 32 {
            return Err("打开失败".into());
        }
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let _ = target;
        Err("当前仅支持 Windows".into())
    }
}
fn folder(app: &tauri::AppHandle, name: &str) -> Result<PathBuf, String> {
    let path = app.path();
    match name {
        "desktop" => path.desktop_dir(),
        "documents" => path.document_dir(),
        "downloads" => path.download_dir(),
        "pictures" => path.picture_dir(),
        "music" => path.audio_dir(),
        "videos" => path.video_dir(),
        _ => return Err("仅允许常用文件夹".into()),
    }
    .map_err(|_| "文件夹不可用".into())
}
#[tauri::command]
pub async fn desktop_tool(
    app: tauri::AppHandle,
    window: WebviewWindow,
    state: State<'_, Runtime>,
    name: String,
    args: Value,
) -> Result<Value, String> {
    authorize(&window)?;
    if !state.settings.lock().unwrap()["agentEnabled"]
        .as_bool()
        .unwrap_or(false)
    {
        return Err("本机助手已关闭".into());
    }
    let key = match name.as_str() {
        "list_files" | "open_folder" => Some("folder"),
        "open_app" => Some("app"),
        "open_url" | "read_web" => Some("url"),
        "search_web" => Some("query"),
        "time" | "system_info" | "disk_space" | "processes" => None,
        _ => return Err("不支持的本机工具".into()),
    };
    let object = args.as_object().ok_or("工具参数无效")?;
    if object.len() != usize::from(key.is_some()) || key.is_some_and(|k| args[k].as_str().is_none())
    {
        return Err("工具参数无效".into());
    }
    let text = key.and_then(|k| args[k].as_str()).unwrap_or("");
    if text.len() > 2048 || text.chars().any(char::is_control) {
        return Err("工具参数无效".into());
    }
    if name!="time" {privacy::confirm(&window,&state,&format!("本机工具：{name}"),&format!("参数：{}。文件列表可能暴露文件名；进程与系统信息可能暴露正在使用的软件与电脑配置。网页请求会向目标网站发送您的 IP。",args.to_string())).await?;}
    if !state.settings.lock().unwrap()["agentEnabled"].as_bool().unwrap_or(false){return Err("本机助手已关闭".into())}
    let query_script=match name.as_str(){
        "time"=>return Ok(json!({"iso":chrono::Utc::now().to_rfc3339(),"local":chrono::Local::now().to_rfc3339()})),
        "system_info"=>Some("$c=Get-CimInstance Win32_Processor|Select-Object -First 1;$o=Get-CimInstance Win32_OperatingSystem;@{platform='win32';architecture=$env:PROCESSOR_ARCHITECTURE;release=$o.Version;cpu=$c.Name;logicalCores=[Environment]::ProcessorCount;totalMemoryGiB=[math]::Round($o.TotalVisibleMemorySize/1MB,2);availableMemoryGiB=[math]::Round($o.FreePhysicalMemory/1MB,2)}|ConvertTo-Json -Compress"),
        "disk_space"=>Some("@(Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3' | Select-Object DeviceID,Size,FreeSpace)|ConvertTo-Json -Compress"),
        "processes"=>Some("@(Get-Process|Sort-Object WorkingSet64 -Descending|Select-Object -First 15 ProcessName,@{n='memoryMiB';e={[math]::Round($_.WorkingSet64/1MB,1)}})|ConvertTo-Json -Compress"),
        "list_files"=>{let path=folder(&app,text)?;let entries=fs::read_dir(path).map_err(|_|"无法读取文件夹")?;let mut names=Vec::new();let mut count=0;for e in entries.flatten(){count+=1;if names.len()<40{names.push(json!({"name":redact(&e.file_name().to_string_lossy()).chars().take(160).collect::<String>(),"type":if e.file_type().is_ok_and(|t|t.is_dir()){"folder"}else{"file"}}));}}return Ok(json!({"folder":text,"entries":names,"total":count,"truncated":count>40}));},
        "open_folder"=>{open(&folder(&app,text)?.to_string_lossy())?;return Ok(json!({"opened":text}));},
        "open_app"=>{let target=match text{"calculator"=>"calc.exe","notepad"=>"notepad.exe","explorer"=>"explorer.exe","task_manager"=>"taskmgr.exe","settings"=>"ms-settings:",_=>return Err("程序不在允许列表".into())};let target=if target.ends_with(".exe") {let windows=std::env::var("SystemRoot").unwrap_or_else(|_|"C:\\Windows".into());format!("{windows}\\{}{target}",if target=="explorer.exe"{""}else{"System32\\"})}else{target.into()};open(&target)?;return Ok(json!({"launched":text}));},
        "open_url"=>{let url=super::web::public_url(text)?;open(url.as_str())?;return Ok(json!({"opened":url.as_str(),"notice":"网页已打开；需要正文请继续调用 read_web"}));},
        "read_web"=>return super::web::read(text).await,
        "search_web"=>{if text.chars().count()>200{return Err("搜索词过长".into());}let mut url=reqwest::Url::parse("https://www.bing.com/search").unwrap();url.query_pairs_mut().append_pair("q",text);return super::web::read(url.as_str()).await;},
        _=>None
    };
    let script = query_script.ok_or("不支持的本机工具")?.to_owned();
    tauri::async_runtime::spawn_blocking(move || query(&script))
        .await
        .map_err(|_| "系统查询中断")?
}
pub fn autostart(enabled: bool) -> Result<(), String> {
    #[cfg(windows)]
    unsafe {
        use windows_sys::Win32::System::Registry::*;
        let mut key = std::ptr::null_mut();
        if RegOpenKeyExW(
            HKEY_CURRENT_USER,
            wide("Software\\Microsoft\\Windows\\CurrentVersion\\Run").as_ptr(),
            0,
            KEY_SET_VALUE,
            &mut key,
        ) != 0
        {
            return Err("无法设置开机启动".into());
        }
        let name = wide("PlanaAliveNext");
        let result = if enabled {
            let exe = std::env::current_exe().map_err(|_| "程序路径不可用")?;
            let value = wide(&format!("\"{}\" --background", exe.display()));
            RegSetValueExW(
                key,
                name.as_ptr(),
                0,
                REG_SZ,
                value.as_ptr() as _,
                (value.len() * 2) as u32,
            )
        } else {
            RegDeleteValueW(key, name.as_ptr())
        };
        RegCloseKey(key);
        if result != 0 && result != 2 {
            return Err("开机启动设置失败".into());
        }
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let _ = enabled;
        Ok(())
    }
}
pub fn remove_old_startup(old:&std::path::Path)->Result<(),String>{
    #[cfg(windows)]unsafe{
        use windows_sys::Win32::System::Registry::*;
        let mut key=std::ptr::null_mut();
        if RegOpenKeyExW(HKEY_CURRENT_USER,wide("Software\\Microsoft\\Windows\\CurrentVersion\\Run").as_ptr(),0,KEY_QUERY_VALUE|KEY_SET_VALUE,&mut key)!=0{return Err("无法检查旧启动项".into())}
        let old=old.to_string_lossy().to_lowercase();let mut remove=Vec::new();
        for index in 0..2048{
            let mut name=vec![0u16;16384];let mut name_len=name.len() as u32;let mut data=vec![0u8;65536];let mut data_len=data.len() as u32;let mut kind=0;
            let result=RegEnumValueW(key,index,name.as_mut_ptr(),&mut name_len,std::ptr::null(),&mut kind,data.as_mut_ptr(),&mut data_len);
            if result==259{break}if result!=0||kind!=REG_SZ{continue}
            let name=String::from_utf16_lossy(&name[..name_len as usize]);if name=="PlanaAliveNext"{continue}
            let chars:Vec<u16>=data[..data_len as usize].chunks_exact(2).map(|b|u16::from_le_bytes([b[0],b[1]])).collect();
            let command=String::from_utf16_lossy(&chars).trim_end_matches('\0').trim().to_lowercase();
            if command==old||command.starts_with(&format!("\"{old}\""))||command.starts_with(&format!("{old} ")){remove.push(name)}
        }
        for name in remove{RegDeleteValueW(key,wide(&name).as_ptr());}RegCloseKey(key);
    }
    #[cfg(not(windows))]let _=old;
    Ok(())
}
pub fn shortcuts(app: tauri::AppHandle) {
    #[cfg(windows)]
    std::thread::spawn(move || unsafe {
        use windows_sys::Win32::UI::{Input::KeyboardAndMouse::*, WindowsAndMessaging::*};
        let p = RegisterHotKey(
            std::ptr::null_mut(),
            1,
            MOD_CONTROL | MOD_ALT | MOD_NOREPEAT,
            0x50,
        ) != 0;
        let m = RegisterHotKey(
            std::ptr::null_mut(),
            2,
            MOD_CONTROL | MOD_ALT | MOD_NOREPEAT,
            0x4D,
        ) != 0;
        let _ = app.emit("shortcut-status", json!({"clickThrough":p,"messages":m}));
        let mut msg: MSG = std::mem::zeroed();
        while GetMessageW(&mut msg, std::ptr::null_mut(), 0, 0) > 0 {
            if msg.message == WM_HOTKEY {
                if msg.wParam == 2 {
                    let _ = crate::reveal_panel(app.clone());
                } else if msg.wParam == 1 {
                    let runtime = app.state::<Runtime>();
                    let mut settings = runtime.settings.lock().unwrap();
                    settings["clickThrough"] =
                        json!(!settings["clickThrough"].as_bool().unwrap_or(false));
                    let next = settings.clone();
                    drop(settings);
                    let _ = crate::apply_character(&app, &next);
                    let _ = store(runtime.directory.join("settings.json"), &next);
                }
            }
        }
    });
}

#[cfg(windows)]
pub fn own_foreground() -> bool {
    unsafe {
        use windows_sys::Win32::System::StationsAndDesktops::*;
        use windows_sys::Win32::UI::WindowsAndMessaging::*;
        let desktop = OpenInputDesktop(0, 0, DESKTOP_READOBJECTS);
        if desktop.is_null() {
            return false;
        }
        CloseDesktop(desktop);
        let mut pid = 0;
        GetWindowThreadProcessId(GetForegroundWindow(), &mut pid);
        pid == std::process::id()
    }
}
#[cfg(not(windows))]
pub fn own_foreground() -> bool {
    false
}

#[tauri::command]
pub fn desktop_presence(window: WebviewWindow, state:State<Runtime>) -> Result<Value, String> {
    authorize(&window)?;
    if !state.settings.lock().unwrap()["agentEnabled"].as_bool().unwrap_or(false){return Ok(json!({"available":false}))}
    // Presence only reads geometry and idle time; it never reads titles, process names or text.
    #[cfg(windows)]unsafe{
        use windows_sys::Win32::{Foundation::RECT,Graphics::Gdi::*,System::{StationsAndDesktops::*,SystemInformation::*},UI::{Input::KeyboardAndMouse::*,WindowsAndMessaging::*}};
        let desktop=OpenInputDesktop(0,0,DESKTOP_READOBJECTS);if desktop.is_null(){return Ok(json!({"available":false}))}CloseDesktop(desktop);
        let hwnd=GetForegroundWindow();if hwnd.is_null(){return Ok(json!({"available":false}))}
        let mut info:MONITORINFO=std::mem::zeroed();info.cbSize=std::mem::size_of::<MONITORINFO>() as u32;let mut rect:RECT=std::mem::zeroed();
        let fullscreen=GetWindowRect(hwnd,&mut rect)!=0&&GetMonitorInfoW(MonitorFromWindow(hwnd,MONITOR_DEFAULTTONEAREST),&mut info)!=0&&rect.left<=info.rcMonitor.left&&rect.top<=info.rcMonitor.top&&rect.right>=info.rcMonitor.right&&rect.bottom>=info.rcMonitor.bottom;
        let mut idle=LASTINPUTINFO{cbSize:std::mem::size_of::<LASTINPUTINFO>() as u32,dwTime:0};GetLastInputInfo(&mut idle);
        return Ok(json!({"available":true,"fullscreen":fullscreen,"idleSeconds":GetTickCount().wrapping_sub(idle.dwTime)/1000}));
    }
    #[cfg(not(windows))]Ok(json!({"available":false}))
}

#[cfg(test)]mod privacy_tests{
 use super::*;
 #[test]fn common_sensitive_text_is_redacted_before_model_use(){
  let clean=redact("key sk-abcdefgh12345678 phone 13800138000 email test@example.com path C:\\Users\\PrivateUser\\Documents id 110101199001010011");
  for secret in ["sk-abcdefgh12345678","13800138000","test@example.com","PrivateUser","110101199001010011"]{assert!(!clean.contains(secret),"unmasked sensitive category");}
 }
}
