// Main-process only: bounded, read-only Windows accessibility text; no screenshots.
const { execFile } = require('node:child_process');
const path = require('node:path');
const script = String.raw`$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[Text.Encoding]::UTF8
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
Add-Type -TypeDefinition @'
using System;using System.Runtime.InteropServices;
public class PlanaTextSafety {
 [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr h,int index);
}
'@
$root=[Windows.Automation.AutomationElement]::FromHandle([IntPtr]__WINDOW_HANDLE__)
if(!$root -or $root.Current.ProcessId -ne __PROCESS_ID__){throw 'Window changed'}
if($root.Current.Name -match 'password|1password|keepass|bitwarden|credential|incognito|inprivate|private browsing|隐私|无痕|隐身|密码|验证码|支付|网银|银行|口令|登录|sign.?in|log.?in'){throw 'Private window'}
$walker=[Windows.Automation.TreeWalker]::ControlViewWalker
$queue=New-Object 'Collections.Generic.Queue[Windows.Automation.AutomationElement]'
$queue.Enqueue($root)
$parts=New-Object 'Collections.Generic.List[string]'
$seen=New-Object 'Collections.Generic.HashSet[string]'
$watch=[Diagnostics.Stopwatch]::StartNew()
$bounds=$root.Current.BoundingRectangle
$count=0
$length=0
while($queue.Count -gt 0 -and $count -lt 600 -and $length -lt 6000 -and $watch.ElapsedMilliseconds -lt 1800){
 $element=$queue.Dequeue();$count++
 try{
  $current=$element.Current
  if($current.IsOffscreen -or $current.IsPassword){continue}
  if($current.ClassName -match 'edit|textbox|password' -and $current.NativeWindowHandle -ne 0 -and (([PlanaTextSafety]::GetWindowLong([IntPtr]$current.NativeWindowHandle,-16) -band 32) -ne 0)){continue}
  $rect=$current.BoundingRectangle
  if($rect.IsEmpty -or $rect.Width -le 0 -or $rect.Height -le 0 -or !$rect.IntersectsWith($bounds)){continue}
  $text=''
  $pattern=$null
  if($current.ControlType -eq [Windows.Automation.ControlType]::Edit -and $element.TryGetCurrentPattern([Windows.Automation.TextPattern]::Pattern,[ref]$pattern)){
   $text=(@($pattern.GetVisibleRanges() | ForEach-Object {$_.GetText(1500)}) -join " ")
  }elseif($current.ControlType -ne [Windows.Automation.ControlType]::Document -and $current.ControlType -ne [Windows.Automation.ControlType]::Window){$text=$current.Name}
  if($text -and $seen.Add($text)){$parts.Add($text);$length+=$text.Length}
  $child=$walker.GetFirstChild($element)
  $siblings=0
  while($null -ne $child -and $siblings -lt 200 -and $queue.Count -lt 600 -and $watch.ElapsedMilliseconds -lt 1800){
   $queue.Enqueue($child);$child=$walker.GetNextSibling($child);$siblings++
  }
 }catch{}
}
@{text=($parts -join [Environment]::NewLine);truncated=($queue.Count -gt 0 -or $length -gt 6000)} | ConvertTo-Json -Compress
`;
// 发出前尽力遮盖常见的个人号码。顺序有讲究：先身份证号，再卡号，最后手机号。
// 分隔符只认空格和连字符、不跨行，避免把逐行排列的年份等数字误当成卡号。
function maskIdentifiers(value) {
  return String(value)
    // 18 位身份证号：6 位地区码 + 出生年月日 + 3 位顺序码 + 校验位（数字或 X）
    .replace(/(?<![0-9A-Za-z])\d{6}(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dXx](?![0-9A-Za-z])/g, '[证件号]')
    // 16–19 位银行卡号，可按 4 位分组；首位限 3–6 和 9（常见卡组织及部分老银行卡），排除年份和时间戳
    .replace(/(?<!\d)[3-69]\d{3}(?:[ -]?\d{4}){3}(?:[ -]?\d{1,3})?(?!\d)/g, '[卡号]')
    // 大陆手机号，可带 +86 前缀，可写成 3-4-4 分组
    .replace(/(?<!\d)(?:\+?86[ -]?)?1[3-9]\d(?:[ -]?\d{4}){2}(?!\d)/g, '[手机号]');
}
function sanitizeWindowText(value) {
  return maskIdentifiers(String(value ?? '').slice(0, 12000)
    .replace(/\b(?:sk-[a-z0-9_-]{8,}|Bearer\s+\S+|(?:api[_-]?key|token|password|密码|口令)\s*[:=：]\s*\S+)/gi, '[已隐藏]')
    .replace(/https?:\/\/\S+/gi, '[网页地址]')
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, '[邮箱]')
    .replace(/[\x00-\x08\x0b-\x1f\x7f]/g, ' ')).trim().slice(0, 6000);
}
async function readWindowText(observation, signal, run = execFile) {
  const target = observation?.windowTarget;
  if (!target || !/^[1-9]\d{0,15}$/.test(target.handle) || !Number.isInteger(target.processId) || target.processId <= 0) return Promise.resolve({ text: '', status: 'unavailable' });
  signal?.throwIfAborted();
  const command = script.replace('__WINDOW_HANDLE__', target.handle).replace('__PROCESS_ID__', String(target.processId));
  return new Promise((resolve, reject) => {
    run(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe'),
      ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(command, 'utf16le').toString('base64')],
      { windowsHide: true, timeout: 6000, maxBuffer: 128 * 1024, encoding: 'utf8', signal }, (error, stdout) => {
        if (signal?.aborted) return reject(signal.reason);
        if (error) return resolve({ text: '', status: 'unavailable' });
        try {
          const raw = JSON.parse(stdout.replace(/^\uFEFF/, '').trim()), text = sanitizeWindowText(raw.text);
          resolve({ text, status: text ? 'readable' : 'unavailable', truncated: Boolean(raw.truncated || String(raw.text ?? '').length > 6000) });
        } catch { resolve({ text: '', status: 'unavailable' }); }
      });
  });
}
module.exports = { readWindowText, sanitizeWindowText, maskIdentifiers };
