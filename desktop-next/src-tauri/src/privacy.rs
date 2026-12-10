use crate::*;
#[derive(Debug)]
pub enum ConsentFailure { Unavailable, Interrupted, Denied, Unsupported }
impl From<ConsentFailure> for String {
    fn from(value:ConsentFailure)->Self { match value {
        ConsentFailure::Unavailable=>"授权窗口不可用",
        ConsentFailure::Interrupted=>"授权中断",
        ConsentFailure::Denied=>"用户未授权本次操作，请勿重复申请或改用其他工具读取同一内容",
        ConsentFailure::Unsupported=>"当前平台无法进行本机授权",
    }.into() }
}
// Process memory only: settings and imports must never grant a future session.
#[derive(Default)]
pub struct SessionConsent { allowed: AtomicBool }
// Persisted permission is limited to the enabled environment inputs, never tools.
pub fn background_allowed(settings:&Value,vision:bool)->bool {
    settings["agentEnabled"]==true && settings["awarenessEnabled"]==true
        && settings["backgroundAwareness"]==true && (!vision || settings["visionEnabled"]==true)
}
// Never applies to screenshots, explicit tool calls, or background observation.
pub fn remembered_chat_allowed(settings:&Value,automatic_chat:bool,background:bool)->bool{
    automatic_chat && !background && settings["agentEnabled"]==true
        && settings["awarenessEnabled"]==true && settings["rememberChatAwarenessConsent"]==true
}
pub fn remembered_vision_allowed(settings:&Value,endpoint:&str,automatic_chat:bool,background:bool)->bool{
    automatic_chat && !background && !endpoint.is_empty()
        && settings["agentEnabled"]==true && settings["awarenessEnabled"]==true
        && settings["visionEnabled"]==true && settings["rememberChatVisionEndpoint"]==endpoint
}
#[derive(Clone,Copy,Debug,PartialEq,Eq)]
enum Decision { Once, Remember }
#[derive(Clone,Copy)]
enum Scope<'a> { OneTime, ChatAwareness, ChatVision(&'a str) }
impl Scope<'_>{
    fn dialog(self)->Option<(&'static str,&'static str)>{
        match self {
            Self::OneTime=>None,
            Self::ChatAwareness=>Some(("本机隐私授权 · 聊天自动读取","“不再提醒”会允许本次及以后发送消息时自动读取前台窗口信息，以及已开启的可见文字，结果可能发送给配置的文本服务。不包括截图、后台感知或其他工具。可在「感知与主动陪伴」中撤销。")),
            Self::ChatVision(_)=>Some(("本机隐私授权 · 聊天截图上传","“不再提醒”会允许本次及以后聊天时截取当前窗口，并将实际画面上传到上方所示视觉服务。图片不会自动遮挡隐私。此授权不包括后台截图或其他操作，可在「感知与主动陪伴」中撤销。")),
        }
    }
}

impl SessionConsent {
    pub fn enabled(&self)->bool { self.allowed.load(Ordering::Acquire) }
    fn set(&self,enabled:bool) { self.allowed.store(enabled,Ordering::Release); }
}
#[tauri::command]
pub fn set_session_consent(app:tauri::AppHandle,window:WebviewWindow,state:State<Runtime>,enabled:bool)->Result<bool,String> {
    authorize(&window)?;
    state.session_consent.set(enabled);
    let _=app.emit("session-consent-changed",enabled);
    Ok(state.session_consent.enabled())
}
pub async fn confirm(window:&WebviewWindow,state:&Runtime,operation:&str,details:&str)->Result<(),ConsentFailure>{
    confirm_request(window,state,operation,details,Scope::OneTime).await.map(|_|())
}
pub async fn confirm_chat_awareness(window:&WebviewWindow,state:&Runtime,operation:&str,details:&str)->Result<bool,ConsentFailure>{
    confirm_request(window,state,operation,details,Scope::ChatAwareness).await.map(|decision|decision==Decision::Remember)
}
pub async fn confirm_chat_vision(window:&WebviewWindow,state:&Runtime,operation:&str,details:&str,endpoint:&str)->Result<bool,ConsentFailure>{
    confirm_request(window,state,operation,details,Scope::ChatVision(endpoint)).await.map(|decision|decision==Decision::Remember)
}
async fn confirm_request(window:&WebviewWindow,state:&Runtime,operation:&str,details:&str,scope:Scope<'_>)->Result<Decision,ConsentFailure>{
    if state.session_consent.enabled() { return Ok(Decision::Once); }
    let text_url={let p=state.provider.lock().unwrap();if p.channel=="cloud"{CLOUD.to_owned()}else{p.url.clone()}};
    let vision_url=match scope{Scope::ChatVision(endpoint)=>endpoint.to_owned(),_=>state.vision.lock().unwrap().url.clone()};
    let dialog=scope.dialog();
    let question=if dialog.is_some(){"取消不会执行本次读取或操作。请选择允许范围。"}else{"取消不会执行本次读取或操作。是否仅允许这一次？"};
    let message=format!("普拉娜请求：{operation}\n\n{details}\n\n结果可能发送给您配置的文本服务：{}\n画面仅发送给您配置的视觉服务：{}\n\n请先遮住或关闭：密码、验证码、API Key、聊天记录、姓名与联系方式、文件名和财务信息。文字会尽力遮蔽常见密钥及联系方式，但不能保证识别所有隐私；截图无法自动可靠遮蔽。\n\n{question}",if text_url.is_empty(){"旧版服务器通道"}else{&text_url},if vision_url.is_empty(){"未配置"}else{&vision_url});
    #[cfg(windows)]{
        let hwnd=window.hwnd().map_err(|_|ConsentFailure::Unavailable)?.0 as isize;
        tauri::async_runtime::spawn_blocking(move||{
            use windows_sys::Win32::UI::WindowsAndMessaging::*;
            let text:Vec<u16>=message.encode_utf16().chain(Some(0)).collect();
            if let Some((title,footer))=dialog {
                if let Some(result)=chat_consent_dialog(hwnd,title,&text,footer){return result;}
            }
            let title:Vec<u16>="本机隐私授权 · 仅本次".encode_utf16().chain(Some(0)).collect();
            if unsafe{MessageBoxW(hwnd as _,text.as_ptr(),title.as_ptr(),MB_OKCANCEL|MB_ICONWARNING|MB_DEFBUTTON2|MB_SETFOREGROUND)}==IDOK {
                Ok(Decision::Once)
            }else{Err(ConsentFailure::Denied)}
        }).await.map_err(|_|ConsentFailure::Interrupted)?
    }
    #[cfg(not(windows))]{let _=(window,message,dialog);Err(ConsentFailure::Unsupported)}
}

#[cfg(windows)]
fn chat_consent_dialog(hwnd:isize,title:&str,text:&[u16],footer:&str)->Option<Result<Decision,ConsentFailure>>{
    use windows_sys::Win32::UI::{Controls::*,WindowsAndMessaging::{IDOK,IDCANCEL}};
    const REMEMBER:i32=100;
    let wide=|value:&str|value.encode_utf16().chain(Some(0)).collect::<Vec<u16>>();
    let allow=wide("仅允许本次");
    let cancel=wide("取消");
    let remember=wide("不再提醒");
    let title=wide(title);
    let footer=wide(footer);
    let buttons=[
        TASKDIALOG_BUTTON{nButtonID:REMEMBER,pszButtonText:remember.as_ptr()},
        TASKDIALOG_BUTTON{nButtonID:IDOK,pszButtonText:allow.as_ptr()},
        TASKDIALOG_BUTTON{nButtonID:IDCANCEL,pszButtonText:cancel.as_ptr()},
    ];
    let config=TASKDIALOGCONFIG{
        cbSize:std::mem::size_of::<TASKDIALOGCONFIG>() as u32,
        hwndParent:hwnd as _,
        dwFlags:TDF_ALLOW_DIALOG_CANCELLATION|TDF_POSITION_RELATIVE_TO_WINDOW,
        pszWindowTitle:title.as_ptr(),
        Anonymous1:TASKDIALOGCONFIG_0{pszMainIcon:TD_WARNING_ICON},
        pszContent:text.as_ptr(),
        cButtons:buttons.len() as u32,
        pButtons:buttons.as_ptr(),
        nDefaultButton:IDCANCEL,
        pszFooter:footer.as_ptr(),
        ..Default::default()
    };
    let mut choice=0;
    let status=unsafe{TaskDialogIndirect(&config,&mut choice,std::ptr::null_mut(),std::ptr::null_mut())};
    if status<0{return None}
    Some(match choice{
        IDOK=>Ok(Decision::Once),
        REMEMBER=>Ok(Decision::Remember),
        _=>Err(ConsentFailure::Denied),
    })
}

#[cfg(test)]
mod session_tests {
    use super::*;
    #[test]
    fn remembered_chat_consent_is_scoped_defaults_off_and_can_be_revoked() {
        let mut settings=defaults();
        settings["agentEnabled"]=json!(true);
        settings["awarenessEnabled"]=json!(true);
        assert!(!remembered_chat_allowed(&settings,true,false));
        let settings=validate(&json!({"rememberChatAwarenessConsent":true}),&settings).unwrap();
        let settings:Value=serde_json::from_str(&serde_json::to_string(&settings).unwrap()).unwrap();
        assert!(remembered_chat_allowed(&settings,true,false));
        assert!(!remembered_chat_allowed(&settings,false,false));
        assert!(!remembered_chat_allowed(&settings,true,true));
        assert!(!background_allowed(&settings,false));
        assert!(!SessionConsent::default().enabled());
        let revoked=validate(&json!({"rememberChatAwarenessConsent":false}),&settings).unwrap();
        assert!(!remembered_chat_allowed(&revoked,true,false));
        let paused=validate(&json!({"awarenessEnabled":false}),&settings).unwrap();
        assert!(!remembered_chat_allowed(&paused,true,false));
        assert_eq!(legacy_settings(&settings)["rememberChatAwarenessConsent"],false);
    }
    #[test]
    fn remembered_vision_is_endpoint_bound_and_foreground_only(){
        let endpoint="https://vision.example/v1/chat/completions";
        let mut settings=defaults();
        for key in ["agentEnabled","awarenessEnabled","visionEnabled"] {settings[key]=json!(true);}
        assert!(!remembered_vision_allowed(&settings,endpoint,true,false));
        let granted=validate(&json!({"rememberChatVisionEndpoint":endpoint}),&settings).unwrap();
        let granted:Value=serde_json::from_str(&serde_json::to_string(&granted).unwrap()).unwrap();
        assert!(remembered_vision_allowed(&granted,endpoint,true,false));
        assert!(!remembered_vision_allowed(&granted,"https://different.example/v1/chat/completions",true,false));
        assert!(!remembered_vision_allowed(&granted,endpoint,false,false));
        assert!(!remembered_vision_allowed(&granted,endpoint,true,true));
        assert!(!remembered_chat_allowed(&granted,true,false));
        assert!(!background_allowed(&granted,true));
        let disabled=validate(&json!({"visionEnabled":false}),&granted).unwrap();
        assert!(!remembered_vision_allowed(&disabled,endpoint,true,false));
        let revoked=validate(&json!({"rememberChatVisionEndpoint":""}),&granted).unwrap();
        assert!(!remembered_vision_allowed(&revoked,endpoint,true,false));
        assert_eq!(legacy_settings(&granted)["rememberChatVisionEndpoint"],"");
        assert!(validate(&json!({"rememberChatVisionEndpoint":"https://vision.example"}),&settings).is_err());
    }
    #[test]
    fn background_permission_is_scoped_and_revocable() {
        let mut settings=super::super::defaults();
        assert!(!background_allowed(&settings,false));
        for key in ["agentEnabled","awarenessEnabled","backgroundAwareness"] {settings[key]=json!(true);}
        assert!(background_allowed(&settings,false));assert!(!background_allowed(&settings,true));
        settings["visionEnabled"]=json!(true);assert!(background_allowed(&settings,true));
        settings["backgroundAwareness"]=json!(false);assert!(!background_allowed(&settings,false));
        assert!(!SessionConsent::default().enabled());
    }
    #[test]
    fn consent_is_revocable_and_a_new_process_session_starts_disabled() {
        let session=SessionConsent::default();assert!(!session.enabled());
        session.set(true);assert!(session.enabled());
        session.set(false);assert!(!session.enabled());
        session.set(true);assert!(!SessionConsent::default().enabled());
        assert!(super::super::defaults().get("sessionAutoApprove").is_none());
    }
}
