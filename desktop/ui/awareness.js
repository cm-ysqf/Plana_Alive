const { spawn } = require('node:child_process');
const path = require('node:path');
const { maskIdentifiers } = require('./window-text.js');
// Fixed read-only Win32 bridge; no screenshot, clipboard or keyboard capture.
const foregroundScript = String.raw`$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[Text.Encoding]::UTF8
Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Runtime.InteropServices;
public class PlanaForeground {
 [StructLayout(LayoutKind.Sequential)] public struct RECT { public int left,top,right,bottom; }
 [StructLayout(LayoutKind.Sequential)] public struct MONITORINFO { public int cbSize; public RECT rcMonitor,rcWork; public int flags; }
 [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
 [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder b, int n);
 [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint id);
 [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
 [DllImport("user32.dll")] public static extern IntPtr MonitorFromWindow(IntPtr h, uint flags);
 [DllImport("user32.dll")] public static extern bool GetMonitorInfo(IntPtr h, ref MONITORINFO m);
}
'@
$lastExternalWindow=[IntPtr]::Zero
while($true){
 try{
  $window=[PlanaForeground]::GetForegroundWindow()
  [uint32]$activeProcessId=0
  [void][PlanaForeground]::GetWindowThreadProcessId($window,[ref]$activeProcessId)
  if($activeProcessId -eq __OWN_PROCESS_ID__){$window=$lastExternalWindow}else{$lastExternalWindow=$window}
  $text=New-Object Text.StringBuilder 512
  [void][PlanaForeground]::GetWindowText($window,$text,512)
  [uint32]$foregroundProcessId=0
  [void][PlanaForeground]::GetWindowThreadProcessId($window,[ref]$foregroundProcessId)
  $foregroundProcess=Get-Process -Id $foregroundProcessId -ErrorAction SilentlyContinue
  $rect=New-Object PlanaForeground+RECT
  $info=New-Object PlanaForeground+MONITORINFO
  $info.cbSize=[Runtime.InteropServices.Marshal]::SizeOf($info)
  $isFull=$false
  if([PlanaForeground]::GetWindowRect($window,[ref]$rect) -and [PlanaForeground]::GetMonitorInfo([PlanaForeground]::MonitorFromWindow($window,2),[ref]$info)){
   $isFull=$rect.left -le $info.rcMonitor.left -and $rect.top -le $info.rcMonitor.top -and $rect.right -ge $info.rcMonitor.right -and $rect.bottom -ge $info.rcMonitor.bottom
  }
  @{app=[string]$foregroundProcess.ProcessName;title=$text.ToString();fullscreen=[bool]$isFull;handle=$window.ToInt64().ToString();processId=[int]$foregroundProcessId} | ConvertTo-Json -Compress
 }catch{Write-Output '{"unavailable":true}'}
 Start-Sleep -Milliseconds __POLL_MILLISECONDS__
}`;
function sanitizeObservation(raw, idleSeconds, at = Date.now()) {
  if (!raw || typeof raw.app !== 'string' || typeof raw.title !== 'string' || typeof raw.fullscreen !== 'boolean' || !Number.isFinite(idleSeconds)) return null;
  // Do not send obvious private/authentication windows; this is a best-effort filter.
  if (/password|1password|keepass|bitwarden|credential|incognito|inprivate|private browsing|隐私|无痕|隐身|密码|验证码|支付|网银|银行|口令|登录|sign.?in|log.?in/i.test(raw.app + ' ' + raw.title)) return null;
  const title = maskIdentifiers(raw.title.replace(/https?:\/\/\S+/gi, '[网页地址]').replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, '[邮箱]').replace(/\b(?:sk-|token[=: ]+)[\w-]+/gi, '[已隐藏]').replace(/[\x00-\x1f\x7f]/g,' ')).slice(0,240);
  const value = { app: raw.app.slice(0,80), title, fullscreen: raw.fullscreen, idleSeconds: Math.min(86400, Math.max(0, Math.floor(idleSeconds))), at };
  // Local target identity must never be serialized into a cloud request.
  if (/^[1-9]\d{0,15}$/.test(raw.handle) && Number.isInteger(raw.processId) && raw.processId > 0) Object.defineProperty(value, 'windowTarget', { value: { handle: raw.handle, processId: raw.processId } });
  return value;
}
function createForegroundMonitor({ onChange, onSample = () => {}, onError = () => {}, idle = () => 0, start = spawn, now = Date.now }) {
  let child = null, buffer = '', pollSeconds = null;
  return {
    start(interval = 1) {
      if (!Number.isFinite(interval) || interval < 1 || interval > 10) throw Error('观察间隔须为 1–10 秒');
      if (child && pollSeconds === interval) return;
      const previous = child; child = null; previous?.kill();
      pollSeconds = interval;
      const script = foregroundScript.replace('__POLL_MILLISECONDS__', String(Math.round(interval * 1000))).replace('__OWN_PROCESS_ID__', String(process.pid));
      const processHandle = start(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe'),
        ['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')], { windowsHide: true, stdio: ['ignore','pipe','pipe'] });
      child = processHandle; buffer = '';
      processHandle.stdout.setEncoding('utf8');
      processHandle.stdout.on('data', chunk => {
        if (child !== processHandle) return;
        buffer += chunk;
        if (buffer.length > 16000) { buffer = ''; onChange(null); return; }
        let end;
        while ((end = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0,end).replace(/^\uFEFF/,'').trim(); buffer = buffer.slice(end+1);
          try { const raw = JSON.parse(line); onSample(raw.unavailable !== true && typeof raw.app === 'string' && typeof raw.title === 'string'); onChange(sanitizeObservation(raw, idle(), now())); } catch { onChange(null); }
        }
      });
      processHandle.stderr.on('data', () => {});
      processHandle.on('error', () => { if (child === processHandle) { child = null; onChange(null); onError(); } });
      processHandle.on('exit', () => { if (child === processHandle) { child = null; onChange(null); onError(); } });
    },
    stop() { const previous = child; child = null; buffer = ''; previous?.kill(); onChange(null); },
    get running() { return Boolean(child); }
  };
}
const { createProactiveController } = require('./proactive-controller.js');

module.exports = { foregroundScript, sanitizeObservation, createForegroundMonitor, createProactiveController };
