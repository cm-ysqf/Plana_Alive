//! Dictation and voice calls. Only the main panel may send a complete, bounded voice
//! message, and only to DeepSeek. No audio, raw response or token in diagnostics.
use super::*;
use ring::rand::{SecureRandom, SystemRandom};

const ASR_URL: &str = "https://api.deepseek.com/v1/tools/asr";
const MAX_WAV: usize = 44 + 16_000 * 2 * 60;
const SETUP: &str = "请在「连接与服务」填写 DeepSeek 官方文本通道及 API Key。";

fn official(p: &Provider) -> bool {
    p.channel == "custom" && endpoint(&p.url).is_ok_and(|url| {
        url.scheme() == "https" && url.host_str() == Some("api.deepseek.com")
            && url.port_or_known_default() == Some(443)
            && matches!(url.path(), "/chat/completions" | "/v1/chat/completions")
    })
}

fn valid_wav(w: &[u8]) -> bool {
    if !(44 + 11_200..=MAX_WAV).contains(&w.len()) || w.len() % 2 != 0 { return false; }
    let u32_at = |i: usize| u32::from_le_bytes(w[i..i+4].try_into().unwrap()) as usize;
    &w[..4] == b"RIFF" && u32_at(4) == w.len() - 8 &&
    &w[8..16] == b"WAVEfmt " && u32_at(16) == 16 &&
    w[20..24] == [1,0,1,0] && u32_at(24) == 16_000 && u32_at(28) == 32_000 &&
    w[32..36] == [2,0,16,0] && &w[36..40] == b"data" && u32_at(40) == w.len() - 44
}

fn multipart(wav: &[u8], boundary: &str) -> Vec<u8> {
    // One binary part. No client-controlled filename, metadata or text fields.
    let mut body = format!("--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"speech.wav\"\r\nContent-Type: audio/wav\r\n\r\n").into_bytes();
    body.extend_from_slice(wav);
    body.extend_from_slice(format!("\r\n--{boundary}--\r\n").as_bytes());
    body
}

fn transcript(bytes: &[u8]) -> Result<String, String> {
    let json: Value = serde_json::from_slice(bytes).map_err(|_| "DeepSeek 返回格式异常，请重试。")?;
    let text = json["text"].as_str().unwrap_or_default().trim();
    if text.is_empty() { return Err("没有识别到语音，请再说一遍。".into()); }
    if text.encode_utf16().count() > 2000 || text.chars().any(|c| c.is_control() && !c.is_whitespace()) {
        return Err("识别结果过长或无效，请分成短句再试。".into());
    }
    Ok(text.to_string())
}

fn http_error(status: u16) -> &'static str {
    match status {
        400 | 413 => "录音格式异常或过长，请重新录制短句。",
        401 | 403 => "DeepSeek 密钥无效或没有语音识别权限，请检查文本通道。",
        402 => "DeepSeek 余额不足，请检查账户。",
        404 => "当前 DeepSeek 接口不提供语音识别，请改用文字输入。",
        408 | 504 => "语音识别超时，请重试。",
        429 | 503 => "语音识别服务繁忙，请稍后重试。",
        _ => "语音识别失败，请重试或改用文字输入。"
    }
}

async fn recognize(wav: Vec<u8>, p: &Provider) -> Result<String, String> {
    if !official(p) || p.model.trim().is_empty() || p.encrypted_key.is_empty() { return Err(SETUP.into()); }
    let encrypted = STANDARD.decode(&p.encrypted_key).map_err(|_| SETUP)?;
    let key = String::from_utf8(crypt(&encrypted, true).map_err(|_| SETUP)?).map_err(|_| SETUP)?;
    if key.trim().is_empty() { return Err(SETUP.into()); }
    let mut random = [0u8; 16];
    SystemRandom::new().fill(&mut random).map_err(|_| "无法准备录音上传。")?;
    let boundary = format!("Plana{:032x}", u128::from_le_bytes(random));
    let client = Client::builder()
        .redirect(reqwest::redirect::Policy::none()).https_only(true)
        .timeout(Duration::from_secs(55)).build().map_err(|_| "无法初始化语音识别。")?;
    let mut response = client.post(ASR_URL).bearer_auth(key)
        .header("Content-Type", format!("multipart/form-data; boundary={boundary}"))
        .body(multipart(&wav, &boundary)).send().await.map_err(|e| {
            if e.is_timeout() { "语音识别超时，请重试。" } else { "连接 DeepSeek 失败，请检查网络。" }
        })?;
    if !response.status().is_success() { return Err(http_error(response.status().as_u16()).into()); }
    let mut data = Vec::new();
    while let Some(part) = response.chunk().await.map_err(|_| "未能读取语音识别结果，请重试。")? {
        if data.len() + part.len() > 64 * 1024 { return Err("语音识别响应过长。".into()); }
        data.extend_from_slice(&part);
    }
    transcript(&data)
}

#[tauri::command]
pub async fn deepseek_asr(window: WebviewWindow, state: State<'_, Runtime>, id: String, audio: String) -> Result<String, String> {
    authorize(&window)?;
    if !id.starts_with("asr-") || id.len() > 100 || audio.len() > MAX_WAV.div_ceil(3) * 4 {
        return Err("录音请求无效。".into());
    }
    let wav = STANDARD.decode(audio).map_err(|_| "无法读取录音。")?;
    if !valid_wav(&wav) { return Err("请录制 0.35 至 60 秒的语音。".into()); }
    let p = state.provider.lock().unwrap().clone();
    let cancel = CancellationToken::new();
    {
        let mut requests = state.requests.lock().unwrap();
        if requests.len() >= 16 || requests.keys().any(|k| k.starts_with("asr-")) {
            return Err("上一段语音仍在识别。".into());
        }
        requests.insert(id.clone(), cancel.clone());
    }
    let result = tokio::select! {
        biased;
        _ = cancel.cancelled() => Err("已取消。".to_string()),
        r = recognize(wav, &p) => r,
    };
    state.requests.lock().unwrap().remove(&id);
    let now = state.provider.lock().unwrap();
    if now.channel != p.channel || now.url != p.url || now.model != p.model || now.encrypted_key != p.encrypted_key {
        return Err("文本通道已变化，识别结果未发送。".into());
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn strict_origin() {
        let valid = |url: &str| official(&Provider { url: url.into(), ..Provider::default() });
        for url in ["https://api.deepseek.com","https://api.deepseek.com/v1/","https://api.deepseek.com/chat/completions"] { assert!(valid(url)); }
        for url in ["http://api.deepseek.com","https://api.deepseek.com.evil.org","https://user@api.deepseek.com","https://api.deepseek.com:444/v1","https://proxy.test/v1","https://api.deepseek.com/v1?key=x","https://api.deepseek.com/asr"] { assert!(!valid(url)); }
    }
    #[test]
    fn validate_and_pack() {
        let mut wav = [b"RIFF".as_slice(), &11236u32.to_le_bytes(), b"WAVEfmt ", &16u32.to_le_bytes(), &[1,0,1,0], &16000u32.to_le_bytes(), &32000u32.to_le_bytes(), &[2,0,16,0], b"data", &11200u32.to_le_bytes()].concat();
        wav.resize(11244,0);
        assert!(valid_wav(&wav));
        let req = multipart(&wav,"BOUND");
        assert!(req.starts_with(b"--BOUND\r\nContent-Disposition: form-data; name=\"file\"; filename=\"speech.wav\"\r\nContent-Type: audio/wav\r\n\r\nRIFF"));
        assert!(req.ends_with(b"\r\n--BOUND--\r\n"));
        assert!(!valid_wav(&wav[..100]));
        for offset in [0,4,13,16,20,22,24,28,32,34,36,40] {
            wav[offset]^=1; assert!(!valid_wav(&wav)); wav[offset]^=1;
        }
    }
    #[test]
    fn response_and_safe_errors() {
        assert_eq!(transcript(br#"{"text":" Hi ","duration_ms":800}"#).unwrap(),"Hi");
        assert!(transcript(br#"{"text":" \t"}"#).is_err());
        assert!(transcript(br#"{"error":"secret"}"#).is_err());
        assert!(transcript(b"invalid").is_err());
        assert!(http_error(401).contains("密钥"));
        assert!(http_error(429).contains("繁忙"));
    }
}
