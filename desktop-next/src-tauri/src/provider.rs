pub mod asr;
use crate::*;
use serde::{Deserialize, Serialize};

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default, deny_unknown_fields)]
pub struct Provider {
    pub channel: String,
    pub url: String,
    pub model: String,
    pub prompt_mode: String,
    pub voice: String,
    pub speech_mode: String,
    pub reference_audio: String,
    pub reference_text: String,
    pub text_language: String,
    pub reference_language: String,
    pub speech_speed: String,
    pub speech_proxy: String,
    pub encrypted_key: String,
}
impl Default for Provider {
    fn default() -> Self {
        Self {
            channel: "custom".into(),
            url: String::new(),
            model: String::new(),
            prompt_mode: "system".into(),
            voice: "alloy".into(),
            speech_mode:"openai".into(),reference_audio:String::new(),reference_text:String::new(),text_language:"ja".into(),reference_language:"ja".into(),speech_speed:"1".into(),speech_proxy:String::new(),
            encrypted_key: String::new(),
        }
    }
}
pub fn load(directory: &std::path::Path) -> Provider {
    load_file(directory, "provider.json")
}
pub fn load_file(directory: &std::path::Path, file: &str) -> Provider {
    fs::read(directory.join(file))
        .ok()
        .and_then(|s| serde_json::from_slice(&s).ok())
        .unwrap_or_default()
}
pub fn visible(p: &Provider) -> Value {
    json!({"channel":p.channel,"url":p.url,"model":p.model,"promptMode":p.prompt_mode,"voice":p.voice,"speechMode":p.speech_mode,"referenceAudio":p.reference_audio,"referenceText":p.reference_text,"textLanguage":p.text_language,"referenceLanguage":p.reference_language,"speechSpeed":p.speech_speed,"speechProxy":p.speech_proxy,"hasApiKey":!p.encrypted_key.is_empty(),"ready":p.channel=="custom"&&!p.url.is_empty()&&!p.model.is_empty()})
}
pub fn endpoint(value: &str) -> Result<reqwest::Url, String> {
    let mut url = reqwest::Url::parse(value).map_err(|_| "API 地址无效")?;
    if !matches!(url.scheme(), "http" | "https")
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return Err("API 地址须为不含账号或查询参数的 HTTP(S) 地址".into());
    }
    let base = url.path().trim_end_matches('/');
    let path = if base.ends_with("/chat/completions") {
        base.to_string()
    } else {
        format!(
            "{}/chat/completions",
            if base.is_empty() { "/v1" } else { base }
        )
    };
    url.set_path(&path);
    Ok(url)
}
pub fn vision_destination(p:&Provider)->Option<String>{
    if p.channel!="custom"||p.model.is_empty(){return None}
    endpoint(&p.url).ok().map(|url|url.to_string())
}
#[cfg(windows)]
fn crypt(bytes: &[u8], decrypt: bool) -> Result<Vec<u8>, String> {
    use windows_sys::Win32::{Foundation::LocalFree, Security::Cryptography::*};
    unsafe {
        let input = CRYPT_INTEGER_BLOB {
            cbData: bytes.len() as u32,
            pbData: bytes.as_ptr() as *mut u8,
        };
        let mut output: CRYPT_INTEGER_BLOB = std::mem::zeroed();
        let ok = if decrypt {
            CryptUnprotectData(
                &input,
                std::ptr::null_mut(),
                std::ptr::null(),
                std::ptr::null(),
                std::ptr::null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output,
            )
        } else {
            CryptProtectData(
                &input,
                std::ptr::null(),
                std::ptr::null(),
                std::ptr::null(),
                std::ptr::null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output,
            )
        };
        if ok == 0 {
            return Err("Windows 密钥加密不可用，请重新填写 Key".into());
        }
        let result = std::slice::from_raw_parts(output.pbData, output.cbData as usize).to_vec();
        LocalFree(output.pbData as _);
        Ok(result)
    }
}
#[cfg(not(windows))]
fn crypt(_: &[u8], _: bool) -> Result<Vec<u8>, String> {
    Err("当前平台不支持凭证加密".into())
}
#[tauri::command]
pub fn provider_config(window: WebviewWindow, state: State<Runtime>) -> Result<Value, String> {
    authorize(&window)?;
    Ok(visible(&state.provider.lock().unwrap()))
}
#[tauri::command]
pub fn save_provider(
    app: tauri::AppHandle,
    window: WebviewWindow,
    state: State<Runtime>,
    patch: Value,
) -> Result<Value, String> {
    authorize(&window)?;
    save(&app, &state, patch, "text")
}
#[tauri::command]
pub fn vision_config(window: WebviewWindow, state: State<Runtime>) -> Result<Value, String> {
    authorize(&window)?;
    Ok(visible(&state.vision.lock().unwrap()))
}
#[tauri::command]
pub fn save_vision(
    app: tauri::AppHandle,
    window: WebviewWindow,
    state: State<Runtime>,
    patch: Value,
) -> Result<Value, String> {
    authorize(&window)?;
    save(&app, &state, patch, "vision")
}
fn save(
    app: &tauri::AppHandle,
    state: &Runtime,
    patch: Value,
    kind: &str,
) -> Result<Value, String> {
    let mut guard = if kind=="speech" {
        state.speech.lock().unwrap()
    } else if kind=="vision" {
        state.vision.lock().unwrap()
    } else {
        state.provider.lock().unwrap()
    };
    let mut next = guard.clone();
    for (key, value) in patch.as_object().ok_or("API 设置格式无效")? {
        let text = value
            .as_str()
            .filter(|s| s.len() <= 4000 && !s.chars().any(char::is_control))
            .ok_or("API 设置格式无效")?
            .trim();
        match key.as_str() {
            "channel" => next.channel = text.into(),
            "url" => next.url = text.into(),
            "model" => next.model = text.into(),
            "promptMode" => next.prompt_mode = text.into(),
            "voice" => next.voice = text.into(),
            "speechMode"=>next.speech_mode=text.into(),
            "referenceAudio"=>next.reference_audio=text.into(),
            "referenceText"=>next.reference_text=text.into(),
            "textLanguage"=>next.text_language=text.into(),
            "referenceLanguage"=>next.reference_language=text.into(),
            "speechSpeed"=>next.speech_speed=text.into(),
            "speechProxy" if kind=="speech"=>next.speech_proxy=text.into(),
            "apiKey" => {
                next.encrypted_key = if text.is_empty() {
                    String::new()
                } else {
                    STANDARD.encode(crypt(text.as_bytes(), false)?)
                }
            }
            _ => return Err("未知 API 设置".into()),
        };
    }
    if !matches!(next.channel.as_str(), "cloud" | "custom")
        || !matches!(next.prompt_mode.as_str(), "system" | "task")
    {
        return Err("API 通道或提示模式无效".into());
    }
    if !matches!(next.speech_mode.as_str(),"openai"|"gpt-sovits"|"plana"|"fish-audio")||!next.speech_speed.parse::<f64>().is_ok_and(|n|n.is_finite()&&(0.5..=2.).contains(&n)){return Err("语音类型或语速无效".into())}
    if kind=="speech" && next.speech_mode=="fish-audio" {
        next.model=FISH_MODEL.into();
        if !next.speech_proxy.is_empty(){fish_proxy(&next.speech_proxy).map_err(String::from)?;}
    }
    if kind=="speech" && !guard.encrypted_key.is_empty() && patch.get("apiKey").is_none() &&
        (guard.speech_mode=="fish-audio")!=(next.speech_mode=="fish-audio") {
        return Err("更换 Fish Audio 语音接口时请重新填写或清除 Key".into());
    }
    if !next.url.is_empty() {
        let url = endpoint(&next.url)?;
        if !guard.url.is_empty()
            && !guard.encrypted_key.is_empty()
            && endpoint(&guard.url)?.origin() != url.origin()
            && patch.get("apiKey").is_none()
        {
            return Err("更换服务商时请重新填写或清除 Key".into());
        }
    }
    if kind=="speech" && next.channel=="custom" { validate_speech(&next,"test","validate").map_err(String::from)?; }
    if kind!="speech" && next.channel == "custom" && (next.url.is_empty() || next.model.is_empty()) {
        return Err("请填写 API 地址和模型".into());
    }
    // A new service must prompt again, including when the old address is entered later.
    let revoked_vision=kind=="vision"&&vision_destination(&guard)!=vision_destination(&next)
        && state.settings.lock().unwrap()["rememberChatVisionEndpoint"].as_str().is_some_and(|s|!s.is_empty());
    if revoked_vision {
        write_settings_with(state,false,|previous|validate(&json!({"rememberChatVisionEndpoint":""}),previous))?;
    }
    store(
        state.directory.join(if kind=="speech" {
            "speech-provider.json"
        } else if kind=="vision" {
            "vision-provider.json"
        } else {
            "provider.json"
        }),
        &serde_json::to_value(&next).unwrap(),
    )?;
    *guard = next;
    let value = visible(&guard);
    drop(guard);
    if revoked_vision {
        let _=notify_settings_changed(app,state);
    }
    let _ = app.emit(
        if kind=="speech" {
            "speech-provider-changed"
        } else if kind=="vision" {
            "vision-provider-changed"
        } else {
            "provider-changed"
        },
        &value,
    );
    Ok(value)
}
// Provider HTTP uses a separate cookie-free client. Credentials never enter webviews or cloud requests.
#[tauri::command]
pub async fn provider_generate(
    window: WebviewWindow,
    state: State<'_, Runtime>,
    parameters: Value,
    id: String,
    vision: Option<bool>,
    vision_destination_expected: Option<String>,
    remembered_vision_consent: Option<bool>,
) -> Result<String, failure::Failure> {
    use failure::Failure as F;
    authorize(&window).map_err(|_|F::new("NATIVE_UNAUTHORIZED"))?;
    let is_vision = vision.unwrap_or(false);
    let capture_session=if FEEDBACK_CAPTURE_UNTIL.load(Ordering::Acquire)>chrono::Utc::now().timestamp() as u64{FEEDBACK_CAPTURE_SESSION.load(Ordering::Acquire)}else{0};
    let p = if is_vision {
        state.vision.lock().unwrap().clone()
    } else {
        state.provider.lock().unwrap().clone()
    };
    if is_vision {
        if let Some(expected)=vision_destination_expected.as_deref(){
            if vision_destination(&p).as_deref()!=Some(expected){return Err(F::new("VISION_DESTINATION_CHANGED"))}
        }
        if remembered_vision_consent.unwrap_or(false)
            && !vision_destination_expected.as_deref().is_some_and(|expected|
                privacy::remembered_vision_allowed(&state.settings.lock().unwrap(),expected,true,false)){
            return Err(F::new("CAPTURE_CONSENT_DENIED"))
        }
    }
    if p.channel!="custom" { return Err(F::new("PROVIDER_CHANNEL_INVALID")); }
    if p.model.trim().is_empty()||parameters["model"]!=p.model { return Err(F::new("PROVIDER_MODEL_MISMATCH")); }
    if parameters.to_string().len()>if is_vision {1800000}else{180000} { return Err(F::new("PROVIDER_REQUEST_TOO_LARGE")); }
    if id.is_empty()||id.len()>100 { return Err(F::new("PROVIDER_REQUEST_ID_INVALID")); }
    let token = CancellationToken::new();
    {
        let mut requests = state.requests.lock().unwrap();
        if requests.len() >= 16 || requests.contains_key(&id) {
            return Err(F::new("PROVIDER_BUSY"));
        }
        requests.insert(id.clone(), token.clone());
    }
    let result = async {
        let client = Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(Duration::from_secs(90))
            .build()
            .map_err(|_| F::new("PROVIDER_CLIENT_FAILED"))?;
        let endpoint=endpoint(&p.url).map_err(|_|F::new("PROVIDER_URL_INVALID"))?;
        model_wire(&window,&state,&id,"model_request",json!({"service":if is_vision {"vision"}else{"text"},"url":endpoint.as_str(),"body":parameters}),capture_session);
        let mut request = client.post(endpoint).json(&parameters);
        if !p.encrypted_key.is_empty() {
            let bytes = STANDARD
                .decode(&p.encrypted_key)
                .map_err(|_| F::new("PROVIDER_KEY_ENCODING"))?;
            let key = String::from_utf8(crypt(&bytes, true).map_err(|_|F::new("PROVIDER_KEY_DECRYPT"))?).map_err(|_| F::new("PROVIDER_KEY_DECRYPT"))?;
            request = request.bearer_auth(key);
        }
        let mut response = request
            .send()
            .await
            .map_err(|e|F::new(if e.is_timeout(){"PROVIDER_TIMEOUT"}else if e.is_connect(){"PROVIDER_CONNECT_FAILED"}else{"PROVIDER_SEND_FAILED"}))?;
        model_wire(&window,&state,&id,"model_http",json!({"status":response.status().as_u16()}),capture_session);
        let status=response.status();
        let mut bytes = Vec::new();
        while let Some(part) = response.chunk().await.map_err(|e|F::new(if e.is_timeout(){"PROVIDER_DOWNLOAD_TIMEOUT"}else{"PROVIDER_DOWNLOAD_FAILED"}))? {
            if bytes.len() + part.len() > 256 * 1024 {
                return Err(F::new("PROVIDER_TOO_LARGE"));
            }
            bytes.extend_from_slice(&part);
        }
        if !status.is_success(){
            model_wire(&window,&state,&id,"model_error_response",json!({"status":status.as_u16(),"body":String::from_utf8_lossy(&bytes).chars().take(16000).collect::<String>()}),capture_session);
            return Err(F::http(status.as_u16(),false));
        }
        let data: Value = serde_json::from_slice(&bytes).map_err(|_| {
            model_wire(&window,&state,&id,"model_invalid_json",json!({"body":String::from_utf8_lossy(&bytes).chars().take(16000).collect::<String>()}),capture_session);
            F::new("PROVIDER_JSON_INVALID")
        })?;
        model_wire(&window,&state,&id,"model_response",data.clone(),capture_session);
        let content = response_content(&data)?;
        Ok(content.to_string())
    };
    let answer = tokio::select! {_ = token.cancelled()=>Err(F::new("PROVIDER_CANCELLED")),r=result=>r};
    state.requests.lock().unwrap().remove(&id);
    answer
}
fn response_content(data: &Value) -> Result<&str, failure::Failure> {
    provider_content::validate(data["choices"][0]["message"]["content"].as_str()).map_err(|error|failure::Failure::new(match error {
        provider_content::ContentError::Empty=>"PROVIDER_CONTENT_EMPTY",
        provider_content::ContentError::Invalid=>"PROVIDER_CONTENT_INVALID",
    }))
}
#[cfg(test)]
mod tests {
    use super::*;
    #[cfg(windows)]
    #[test]
    fn credentials_round_trip_without_exposing_key() {
        let key = b"test-provider-credential";
        let encrypted = crypt(key, false).unwrap();
        assert_ne!(encrypted, key);
        assert_eq!(crypt(&encrypted, true).unwrap(), key);
        let config = Provider {
            channel: "custom".into(),
            url: "http://localhost:8000/v1".into(),
            model: "vision-test".into(),
            encrypted_key: STANDARD.encode(encrypted),
            ..Default::default()
        };
        let public = visible(&config);
        assert_eq!(public["hasApiKey"], true);
        assert!(public.get("encryptedKey").is_none());
        assert!(!public.to_string().contains("test-provider-credential"));
        assert!(crypt(b"invalid-encrypted-value", true).is_err());
    }
    #[test]
    fn endpoint_validation() {
        assert_eq!(
            endpoint("https://example.com").unwrap().path(),
            "/v1/chat/completions"
        );
        assert_eq!(
            endpoint("http://localhost:8000/v1/").unwrap().path(),
            "/v1/chat/completions"
        );
        assert!(endpoint("file:///a").is_err());
        assert!(endpoint("https://user:pass@example.com").is_err());
    }
}

#[tauri::command]
pub fn speech_config(window:WebviewWindow,state:State<Runtime>)->Result<Value,String>{authorize(&window)?;Ok(visible(&state.speech.lock().unwrap()))}
#[tauri::command]
pub fn save_speech(app:tauri::AppHandle,window:WebviewWindow,state:State<Runtime>,patch:Value)->Result<Value,String>{authorize(&window)?;save(&app,&state,patch,"speech")}
pub fn speech_endpoint(value:&str)->Result<reqwest::Url,String>{
    let mut url=endpoint(value)?;
    let path=url.path().trim_end_matches("/chat/completions").trim_end_matches('/');
    let path=if path.ends_with("/audio/speech"){path.to_owned()}else{format!("{path}/audio/speech")};
    url.set_path(&path);Ok(url)
}
const FISH_MODEL:&str="s3-pro";
const FISH_VOICE:&str="b44e1193256049f5ab5b39e11e370e81";

fn loopback_host(url:&reqwest::Url)->bool{
    url.host_str().is_some_and(|host|host.eq_ignore_ascii_case("localhost")||
        host.trim_matches(['[',']']).parse::<std::net::IpAddr>().is_ok_and(|ip|ip.is_loopback()))
}
fn fish_proxy(value:&str)->Result<reqwest::Proxy,failure::Failure>{
    use failure::Failure as F;
    let invalid=||F::new("SPEECH_PROXY_INVALID");
    let url=reqwest::Url::parse(value.trim()).map_err(|_|invalid())?;
    if !matches!(url.scheme(),"http"|"https")||!loopback_host(&url)||url.port_or_known_default()==Some(0)||
        !url.username().is_empty()||url.password().is_some()||url.query().is_some()||url.fragment().is_some()||url.path()!="/" {
        return Err(invalid());
    }
    reqwest::Proxy::all(url).map_err(|_|invalid())
}
fn fish_voice(p:&Provider)->&str{
    if p.voice.trim().is_empty(){FISH_VOICE}else{p.voice.trim()}
}
fn fish_text(text:&str,emotion:Option<&str>)->String{
    // Translate only structured project emotions, never modify captions/history or other providers.
    let cue=match emotion {
        Some("happy")=>"happy",Some("excited")=>"excited",Some("affection")=>"affectionate",
        Some("surprised")=>"surprised",Some("angry")=>"angry",Some("sad")=>"sad",
        Some("embarrassed")=>"embarrassed",Some("dizzy")=>"confused",_=>"",
    };
    if cue.is_empty(){text.to_owned()}else{format!("[{cue}] {text}")}
}
#[tauri::command]
pub fn open_fish_voice_library(window:WebviewWindow)->Result<(),String>{
    authorize(&window)?;
    system::open("https://fish.audio/")
}
pub fn speech_request(p:&Provider,text:&str,emotion:Option<&str>)->Result<(reqwest::Url,Value),String>{
    let mut url=endpoint(&p.url)?;
    let base=url.path().trim_end_matches("/chat/completions").trim_end_matches('/');
    let path=match p.speech_mode.as_str(){
        "gpt-sovits"=>if base.ends_with("/tts"){base.to_owned()}else if base=="/v1"{"/tts".to_owned()}else{format!("{base}/tts")},
        "plana"=>if base.ends_with("/api/tts"){base.to_owned()}else if base=="/v1"{"/api/tts".to_owned()}else{format!("{base}/api/tts")},
        "fish-audio"=>if base.ends_with("/tts"){base.to_owned()}else{format!("{base}/tts")},
        _=>return Ok((speech_endpoint(&p.url)?,json!({"model":p.model,"voice":p.voice,"input":text,"response_format":"wav"})))
    };
    url.set_path(&path);
    let body=if p.speech_mode=="gpt-sovits"{json!({"text":text,"text_lang":p.text_language,"ref_audio_path":p.reference_audio,"prompt_text":p.reference_text,"prompt_lang":p.reference_language,"speed_factor":p.speech_speed.parse::<f64>().unwrap_or(1.),"media_type":"wav","streaming_mode":false,"text_split_method":"cut5"})}else if p.speech_mode=="fish-audio"{json!({"text":fish_text(text,emotion),"reference_id":fish_voice(p),"format":"wav"})}else{json!({"text":text})};
    Ok((url,body))
}
fn validate_speech(p:&Provider,text:&str,id:&str)->Result<(),failure::Failure>{
    use failure::Failure as F;
    if p.channel!="custom" { return Err(F::new("SPEECH_CHANNEL_INVALID")); }
    if p.url.trim().is_empty() { return Err(F::new("SPEECH_URL_MISSING")); }
    let url=endpoint(&p.url).map_err(|_| F::new("SPEECH_URL_INVALID"))?;
    if !matches!(p.speech_mode.as_str(),"openai"|"gpt-sovits"|"plana"|"fish-audio") { return Err(F::new("SPEECH_MODE_INVALID")); }
    if p.speech_mode=="openai" {
        if p.model.trim().is_empty() { return Err(F::new("SPEECH_MODEL_MISSING")); }
        if p.voice.trim().is_empty() { return Err(F::new("SPEECH_VOICE_MISSING")); }
    }
    if p.speech_mode=="fish-audio" {
        if url.scheme()!="https"&&!loopback_host(&url){return Err(F::new("SPEECH_URL_INVALID"));}
        let voice=fish_voice(p);
        if voice.len()!=32||!voice.bytes().all(|c|c.is_ascii_hexdigit()){return Err(F::new("SPEECH_VOICE_INVALID"));}
        if !p.speech_proxy.is_empty(){fish_proxy(&p.speech_proxy)?;}
    }
    if text.trim().is_empty() { return Err(F::new("SPEECH_TEXT_EMPTY")); }
    if text.len()>12000 { return Err(F::new("SPEECH_TEXT_TOO_LONG")); }
    if id.is_empty()||id.len()>100 { return Err(F::new("SPEECH_REQUEST_ID_INVALID")); }
    Ok(())
}
fn speech_network_error(error:&reqwest::Error,download:bool)->failure::Failure {
    failure::Failure::new(if download {
        if error.is_timeout() {"SPEECH_DOWNLOAD_TIMEOUT"} else {"SPEECH_DOWNLOAD_FAILED"}
    } else if error.is_timeout() {"SPEECH_TIMEOUT"} else if error.is_connect() {"SPEECH_CONNECT_FAILED"} else {"SPEECH_SEND_FAILED"})
}
fn validate_speech_audio(bytes:&[u8])->Result<(),failure::Failure> {
    if bytes.len()<44||!bytes.starts_with(b"RIFF")||&bytes[8..12]!=b"WAVE" { return Err(failure::Failure::new("SPEECH_WAV_INVALID")); }
    Ok(())
}
fn speech_client(p:&Provider)->Result<Client,failure::Failure>{
    let mut builder=Client::builder().redirect(reqwest::redirect::Policy::none()).timeout(Duration::from_secs(120));
    if p.speech_mode=="fish-audio"&&!p.speech_proxy.is_empty(){builder=builder.proxy(fish_proxy(&p.speech_proxy)?);}
    builder.build().map_err(|_|failure::Failure::new("SPEECH_CLIENT_FAILED"))
}
fn speech_http_request(client:&Client,p:&Provider,url:reqwest::Url,body:&Value)->Result<reqwest::RequestBuilder,failure::Failure>{
    use failure::Failure as F;
    let mut request=client.post(url).json(body);
    if p.speech_mode=="fish-audio"{request=request.header("model",FISH_MODEL);}
    if !p.encrypted_key.is_empty(){
        let bytes=STANDARD.decode(&p.encrypted_key).map_err(|_|F::new("SPEECH_KEY_ENCODING"))?;
        let key=String::from_utf8(crypt(&bytes,true).map_err(|_|F::new("SPEECH_KEY_DECRYPT"))?).map_err(|_|F::new("SPEECH_KEY_DECRYPT"))?;
        request=request.bearer_auth(key);
    }
    Ok(request)
}
#[tauri::command]
pub async fn speech_generate(window:WebviewWindow,state:State<'_,Runtime>,text:String,id:String,emotion:Option<String>)->Result<Value,failure::Failure>{
    use failure::Failure as F;
    authorize(&window).map_err(|_|F::new("NATIVE_UNAUTHORIZED"))?;
    let p=state.speech.lock().unwrap().clone();
    validate_speech(&p,&text,&id)?;
    let token=CancellationToken::new();
    {let mut pending=state.requests.lock().unwrap();if pending.len()>=16||pending.contains_key(&id){return Err(F::new("SPEECH_BUSY"))}pending.insert(id.clone(),token.clone());}
    let task=async {
        let client=speech_client(&p)?;
        let (url,body)=speech_request(&p,&text,emotion.as_deref()).map_err(|_|F::new("SPEECH_URL_INVALID"))?;
        developer_wire(&window,&state,&id,"speech_request",json!({"url":url.as_str(),"body":body}));
        let request=speech_http_request(&client,&p,url,&body)?;
        let mut response=request.send().await.map_err(|e|speech_network_error(&e,false))?;
        developer_wire(&window,&state,&id,"speech_http",json!({"status":response.status().as_u16()}));
        if !response.status().is_success(){return Err(F::http(response.status().as_u16(),true))}
        let mut bytes=Vec::new();while let Some(chunk)=response.chunk().await.map_err(|e|speech_network_error(&e,true))?{if bytes.len()+chunk.len()>20*1024*1024{return Err(F::new("SPEECH_TOO_LARGE"))}bytes.extend_from_slice(&chunk);}
        validate_speech_audio(&bytes)?;
        developer_wire(&window,&state,&id,"speech_audio",json!({"bytes":bytes.len(),"format":"wav"}));
        Ok(json!({"audio":STANDARD.encode(bytes)}))
    };
    let result=tokio::select!{_=token.cancelled()=>Err(F::new("SPEECH_CANCELLED")),r=task=>r};state.requests.lock().unwrap().remove(&id);result
}

#[cfg(test)]
mod speech_tests{
 use super::*;
 #[test]
 fn speech_validation_reports_the_exact_missing_field() {
    let mut p=Provider::default();
    assert_eq!(validate_speech(&p,"test","id").unwrap_err().code,"SPEECH_URL_MISSING");
    p.url="http://127.0.0.1:9880".into();
    assert_eq!(validate_speech(&p,"test","id").unwrap_err().code,"SPEECH_MODEL_MISSING");
    p.model="speech-model".into();p.voice.clear();
    assert_eq!(validate_speech(&p,"test","id").unwrap_err().code,"SPEECH_VOICE_MISSING");
    // These protocols do not use an OpenAI model or voice.
    p.model.clear();p.speech_mode="plana".into();assert!(validate_speech(&p,"test","id").is_ok());
    p.speech_mode="gpt-sovits".into();assert!(validate_speech(&p,"test","id").is_ok());
    assert_eq!(validate_speech(&p," ","id").unwrap_err().code,"SPEECH_TEXT_EMPTY");
    assert_eq!(validate_speech(&p,&"x".repeat(12001),"id").unwrap_err().code,"SPEECH_TEXT_TOO_LONG");
    assert_eq!(validate_speech(&p,"test","").unwrap_err().code,"SPEECH_REQUEST_ID_INVALID");
    p.url="https://private:secret@example.com/v1".into();
    assert_eq!(validate_speech(&p,"test","id").unwrap_err().code,"SPEECH_URL_INVALID");
 }
 #[test]
 fn speech_format_rejection_has_an_explicit_code() {
    for value in [b"{\"error\":\"private\"}".as_slice(),b"ID3 not wav".as_slice(),b"RIFF".as_slice()] {
        assert_eq!(validate_speech_audio(value).unwrap_err().code,"SPEECH_WAV_INVALID");
    }
    let mut bytes=vec![0u8;44];bytes[..4].copy_from_slice(b"RIFF");bytes[8..12].copy_from_slice(b"WAVE");
    assert!(validate_speech_audio(&bytes).is_ok());
 }
 #[test]fn speech_protocols_do_not_send_credentials_or_reference_paths_to_the_wrong_service(){
  let mut p=Provider{url:"http://127.0.0.1:9880".into(),model:"speech-test".into(),reference_audio:"private-reference.wav".into(),..Default::default()};
  let (url,body)=speech_request(&p,"先生。",Some("happy")).unwrap();assert_eq!(url.path(),"/v1/audio/speech");assert_eq!(body["input"],"先生。");assert!(body.get("referenceAudio").is_none());assert!(!body.to_string().contains("private-reference"));
  p.speech_mode="gpt-sovits".into();let (url,body)=speech_request(&p,"先生。",Some("happy")).unwrap();assert_eq!(url.path(),"/tts");assert_eq!(body["ref_audio_path"],"private-reference.wav");assert_eq!(body["streaming_mode"],false);assert_eq!(body["media_type"],"wav");
  p.speech_mode="plana".into();p.url="https://voice.example/api/tts".into();let (url,body)=speech_request(&p,"先生。",Some("happy")).unwrap();assert_eq!(url.path(),"/api/tts");assert_eq!(body,json!({"text":"先生。"}));
 }
 #[test]
 fn fish_contract_and_validation(){
    let mut p=Provider{url:"https://api.fish.audio".into(),speech_mode:"fish-audio".into(),voice:String::new(),reference_audio:"unused.wav".into(),..Default::default()};
    for endpoint in ["https://api.fish.audio","https://api.fish.audio/v1","https://api.fish.audio/v1/tts"] {
        p.url=endpoint.into();
        let (url,body)=speech_request(&p,"先生。",Some("affection")).unwrap();
        assert_eq!(url.as_str(),"https://api.fish.audio/v1/tts");
        assert_eq!(body,json!({"text":"[affectionate] 先生。","reference_id":FISH_VOICE,"format":"wav"}));
        assert!(validate_speech(&p,"先生。","request").is_ok());
    }
    for (emotion,cue) in [("happy","happy"),("excited","excited"),("surprised","surprised"),("angry","angry"),("sad","sad"),("embarrassed","embarrassed"),("dizzy","confused")] {
        assert_eq!(fish_text("test",Some(emotion)),format!("[{cue}] test"));
    }
    assert_eq!(fish_text("test",Some("neutral")),"test");
    assert_eq!(fish_text("test",Some("unknown")),"test");
    assert_eq!(fish_text("test",None),"test");
    p.voice="11223344556677889900aabbccddeeff".into();assert_eq!(speech_request(&p,"test",None).unwrap().1["reference_id"],p.voice);
    p.voice="alloy".into();assert_eq!(validate_speech(&p,"test","id").unwrap_err().code,"SPEECH_VOICE_INVALID");
    p.voice.clear();p.url="http://api.fish.audio/v1/tts".into();assert_eq!(validate_speech(&p,"test","id").unwrap_err().code,"SPEECH_URL_INVALID");
    p.url="https://api.fish.audio/v1/tts".into();
    for proxy in ["http://127.0.0.1:7890","https://localhost:8443","http://[::1]:8080"]{p.speech_proxy=proxy.into();assert!(validate_speech(&p,"test","id").is_ok());}
    for proxy in ["socks5://127.0.0.1:9","http://remote.example:7890","http://127.0.0.1:0","http://user:secret@127.0.0.1:7890","http://localhost:7890/path","https://localhost:7890/?key=x","http://localhost:7890/#x"]{
        p.speech_proxy=proxy.into();assert_eq!(validate_speech(&p,"test","id").unwrap_err().code,"SPEECH_PROXY_INVALID");
    }
    p.speech_mode="gpt-sovits".into();assert!(validate_speech(&p,"test","id").is_ok());
 }
 // All network I/O stays on a dynamically assigned loopback test proxy.
 #[tokio::test]
 async fn fish_http_uses_only_its_configured_proxy_and_contract(){
    use std::io::{Read,Write};
    use std::net::TcpListener;
    let listener=TcpListener::bind("127.0.0.1:0").unwrap();
    listener.set_nonblocking(true).unwrap();
    let address=listener.local_addr().unwrap();
    let fixture=std::thread::spawn(move||{
        let deadline=std::time::Instant::now()+Duration::from_secs(8);
        let mut stream=loop{match listener.accept(){Ok((s,_))=>break s,Err(e) if e.kind()==std::io::ErrorKind::WouldBlock&&std::time::Instant::now()<deadline=>std::thread::sleep(Duration::from_millis(20)),Err(e)=>panic!("local proxy: {e}")}};
        stream.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
        let mut raw=Vec::new();let mut block=[0u8;4096];
        let (header,body)=loop {
            let n=stream.read(&mut block).unwrap();assert!(n>0);raw.extend_from_slice(&block[..n]);
            if let Some(end)=raw.windows(4).position(|p|p==b"\r\n\r\n"){
                let header=String::from_utf8(raw[..end].to_vec()).unwrap();
                let length=header.lines().find_map(|line|{let (key,value)=line.split_once(':')?;key.eq_ignore_ascii_case("content-length").then(||value.trim().parse::<usize>().unwrap())}).unwrap();
                if raw.len()>=end+4+length{break(header,serde_json::from_slice::<Value>(&raw[end+4..end+4+length]).unwrap());}
            }
        };
        let mut wav=[0u8;44];wav[..4].copy_from_slice(b"RIFF");wav[8..12].copy_from_slice(b"WAVE");
        stream.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: audio/wav\r\nContent-Length: 44\r\nConnection: close\r\n\r\n").unwrap();stream.write_all(&wav).unwrap();
        (header,body)
    });
    let mut p=Provider{url:"http://127.0.0.1:1/v1/tts".into(),speech_mode:"fish-audio".into(),voice:String::new(),speech_proxy:format!("http://{address}"),..Default::default()};
    #[cfg(windows)]
    {p.encrypted_key=STANDARD.encode(crypt(b"local-fixture-only",false).unwrap());}
    let client=speech_client(&p).unwrap();
    let (url,body)=speech_request(&p,"先生。",Some("happy")).unwrap();
    let response=speech_http_request(&client,&p,url,&body).unwrap().timeout(Duration::from_secs(8)).send().await.unwrap();
    assert_eq!(response.status(),200);validate_speech_audio(&response.bytes().await.unwrap()).unwrap();
    let (header,body)=fixture.join().unwrap();let lower=header.to_ascii_lowercase();
    assert!(lower.starts_with("post http://127.0.0.1:1/v1/tts http/1.1"));
    assert!(lower.contains("\r\nmodel: s3-pro"));
    #[cfg(windows)]
    assert!(lower.contains("\r\nauthorization: bearer local-fixture-only"));
    assert_eq!(body,json!({"text":"[happy] 先生。","reference_id":FISH_VOICE,"format":"wav"}));
    // A different protocol cannot inherit this proxy even if a stored Fish address remains.
    p.speech_mode="openai".into();p.speech_proxy="invalid".into();
    assert!(speech_client(&p).is_ok());
 }
}

fn developer_wire(window:&WebviewWindow,state:&Runtime,id:&str,stage:&str,data:Value){
    if state.settings.lock().unwrap()["developerMode"].as_bool().unwrap_or(false){let _=window.emit("developer-wire",json!({"requestId":id,"stage":stage,"data":data}));}
}
fn model_wire(window:&WebviewWindow,state:&Runtime,id:&str,stage:&str,data:Value,session:u64){
    if session!=0&&session==FEEDBACK_CAPTURE_SESSION.load(Ordering::Acquire)&&FEEDBACK_CAPTURE_UNTIL.load(Ordering::Acquire)>chrono::Utc::now().timestamp() as u64{
        let _=window.emit("feedback-wire",json!({"requestId":id,"stage":stage,"data":data}));
    }
    developer_wire(window,state,id,stage,data);
}
static FEEDBACK_CAPTURE_UNTIL:AtomicU64=AtomicU64::new(0);
static FEEDBACK_CAPTURE_SESSION:AtomicU64=AtomicU64::new(1);
#[tauri::command]
pub fn set_feedback_capture(window:WebviewWindow,enabled:bool)->Result<(),String>{
    authorize(&window)?;
    FEEDBACK_CAPTURE_SESSION.fetch_add(1,Ordering::AcqRel);
    FEEDBACK_CAPTURE_UNTIL.store(if enabled{chrono::Utc::now().timestamp() as u64+900}else{0},Ordering::Release);
    Ok(())
}
