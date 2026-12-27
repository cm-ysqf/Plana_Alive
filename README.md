<div align="center">

<img src="docs/images/readme-banner.svg" alt="PLANA ALIVE — 让陪伴，留在日常里" width="100%" />

**桌面陪伴 · 语音对话 · 情绪表达 · 直播互动**

[![Windows](https://img.shields.io/badge/Windows-10%20%2F%2011-9674D8?style=flat-square)](https://github.com/cm-ysqf/Plana_Alive/releases)
[![Preview](https://img.shields.io/badge/Preview-0.4.0--alpha.46-E799C1?style=flat-square)](https://github.com/cm-ysqf/Plana_Alive/releases/tag/v0.4.0-alpha.46)
[![Tauri](https://img.shields.io/badge/Tauri-2-24C8D8?style=flat-square)](desktop-next)
[![Rust + React](https://img.shields.io/badge/Rust%20%2B%20React-TypeScript-697BC7?style=flat-square)](desktop-next/src)

[下载客户端](https://github.com/cm-ysqf/Plana_Alive/releases/tag/v0.4.0-alpha.46) · [观看演示](https://www.bilibili.com/video/BV1BPCiztEf4/) · [功能介绍](#她能做什么) · [开发指南](#从源码开始) · [反馈问题](https://github.com/cm-ysqf/Plana_Alive/issues)

</div>

## 老师，我在这里。

**PLANA ALIVE** 将普拉娜带到你的桌面。她可以与你聊天、逐句说话，通过表情、嘴型与光环表达情绪；也可以在你忙碌时安静陪伴，进入 Q 版小憩，再带着光辉回到日常。

Windows 新版使用 **Rust + Tauri 2 + React + TypeScript**。独立角色窗口与控制面板各司其职：收起面板，陪伴仍在。

## 看看她的日常

<div align="center">

[![点击观看 PLANA ALIVE B 站演示](docs/images/video-cover.svg)](https://www.bilibili.com/video/BV1BPCiztEf4/)

**点击封面，在哔哩哔哩观看演示** · `BV1BPCiztEf4`

</div>

GitHub README 不支持内嵌 iframe 播放。上方封面可直接打开视频；另提供带播放器的 [独立演示页](docs/demo.html)，通过本地 HTTP 服务或支持 HTML 的网站打开即可播放。

<details>
<summary>展开查看软件界面</summary>

![PLANA ALIVE 深色界面](docs/images/desktop-preview.png)

</details>

## 她能做什么

| 日常 | 体验 |
| :--- | :--- |
| **桌面上的陪伴** | 独立透明角色窗口、悬停输入、置顶与穿透、自定义尺寸和位置；关闭面板后仍可互动。 |
| **有情绪的回应** | 表情、嘴型、光环随回复联动；字幕随分句语音显示，减少长段等待。 |
| **安静与唤醒** | Q 版小憩、普通形态切换和光辉过渡；开发者模式可直接预览动画。 |
| **自己的 AI 通道** | 文本、视觉、语音分别配置 API 地址、模型及 Key；文本校验和角色控制在本机处理。 |
| **理解当前场景** | 可选窗口文字读取与视觉摘要，把画面解释交给回复模型；本机助手默认关闭。 |
| **直播中的互动** | Windows 支持哔哩哔哩直播姬弹幕窗口读取，面向弹幕回应，可选画面理解。 |
| **顺手的界面** | 浅色 / 深色模式、通透侧栏、主题色与缩放；普拉娜点击光环、随鼠标移动的拖痕均可调。 |
| **持续改进** | 公告、更新检查、下载与升级、反馈入口、诊断导出。 |

### 最近的细节更新

- **普拉娜点击特效**：淡紫圆盘、粉白圆环与二次光晕；默认尺寸更小。
- **鼠标移动拖痕**：无需长按；浅色青蓝、深色淡紫，停止移动后自然消退。
- **外观 → 鼠标特效**：独立开关、光环大小、拖痕粗细与停留时间，设置自动保存。
- **全界面覆盖**：面板、弹窗与同源内嵌页面共享特效，保持正常输入和控件操作。

## 开始使用

1. 在 [v0.4.0-alpha.46 Release](https://github.com/cm-ysqf/Plana_Alive/releases/tag/v0.4.0-alpha.46) 下载 `PlanaAlive-0.4.0-alpha.46-Next.exe`。
2. 在 Windows 上运行程序。需要 **Microsoft Edge WebView2 Runtime**；缺少时请先安装微软官方运行时。
3. 打开 **连接与服务**，按需配置文本、视觉和语音通道。Key、模型权限与服务可用性由所选服务商决定。
4. 在 **桌面与角色** 调整位置和大小，在 **外观与感受** 设置主题与鼠标特效。

> 当前是 **预发布版本**。Windows 新架构仍在迭代，建议保留原配置备份。仓库中的 Android 客户端独立维护，此次 Release 仅提供 Windows 程序。

### 数据与权限

本机助手默认关闭。读取窗口、截图和执行本机操作前按功能请求授权；请在分享画面前隐藏敏感内容。选择自定义服务后，请求会发送到你填写的服务地址。Windows 客户端使用系统 DPAPI 保存服务密钥，**不要将 Key 写入仓库或反馈内容**。

聊天自动读取的确认弹窗可选择「不再提醒」，允许本次及以后发送消息时自动读取当前窗口信息，以及已开启的可见文字。结果可能发给配置的文本服务。该授权不覆盖截图、显式工具请求或后台感知。聊天截图上传的弹窗也可单独选择「不再提醒」，允许以后将实际窗口画面上传到当时授权的视觉服务，更换服务地址后需重新授权。两种授权都可在「感知与主动陪伴」的「主动感知」中分别撤销。

### Windows 语音输入与通话（源码版）

在「连接与服务」选择 DeepSeek 官方文本通道（例如 `https://api.deepseek.com/v1`）并填写自己的 API Key。录音会发送到 DeepSeek 官方语音识别接口，可能产生费用。自定义代理和其他文本服务不启用识别。

- **语音输入**：点输入框内的麦克风开始录音，再点一次结束（最长 60 秒，Esc 取消）。文字追加到草稿；检查后自行发送。
- **语音通话**：另需配置 GPT-SoVITS 或 Fish Audio 语音通道并开启「语音回应」。点「和普拉娜通话」后，桌面角色暂时隐藏。停顿后每段语音会自动转写并作为聊天消息发送，回复交给配置的语音服务合成。通话不调用桌面工具或管理定时任务。
- **窗口与麦克风**：可拖动、缩放和最小化；最小化后仍会聆听。点扬声器图标可调节普拉娜的通话音量，下次通话会记住，不影响麦克风或提醒声。静音只停止收音，不打断已说完的一句。可单独打断当前轮次；挂断或关闭通话窗口会释放麦克风并恢复原先的角色显示状态。

### Fish Audio 语音通道

在「连接与服务 → 独立语音通道」选择「自定义 API → Fish Audio」，会自动填写官方 TTS 地址。按需填写 Fish Audio API Key 和音色 ID，留空音色 ID 使用默认值；也可前往 [Fish Audio](https://fish.audio/) 获取其他音色。可选本机 HTTP(S) 代理仅用于 Fish Audio 语音请求，不影响其他通道。选择 Fish Audio 后，回复原有的逐句情绪控制会转换成 S3 Pro 支持的语音提示，字幕与角色动作不变。连续语音通话仍由原 DeepSeek 文本通道负责识别及回复。

参考官方 [Text to Speech](https://docs.fish.audio/features/text-to-speech) 和 [Emotion Control](https://docs.fish.audio/developer-guide/core-features/emotions) 开发指南。真实语音请求由服务商按账号计费。

## 从源码开始

**准备环境**：Windows 10 / 11、Node.js 22.13+、Rust MSVC 工具链、Visual Studio C++ Build Tools，以及 WebView2 Runtime。

```powershell
git clone --branch Pre-Release https://github.com/cm-ysqf/Plana_Alive.git
cd Plana_Alive
npm ci --prefix desktop-next
npm run desktop --prefix desktop-next
```

构建 Windows 可执行文件：

```powershell
npm run package --prefix desktop-next
```

输出：`desktop-next/src-tauri/target/release/plana-alive-next.exe`。

检查前端与核心逻辑：

```powershell
npm run build --prefix desktop-next
npm test --prefix desktop-next
```

<details>
<summary>项目结构</summary>

| 目录 | 内容 |
| :--- | :--- |
| [`desktop-next/`](desktop-next) | Windows 新版：Rust 原生服务、React 界面和客户端构建脚本 |
| [`desktop/`](desktop) | 旧版 Electron 客户端与兼容模块 |
| [`android/`](android) | Android 客户端及开发说明 |
| [`public/`](public) | 角色渲染、对话协议与共享前端模块 |
| [`prompts/`](prompts) | 角色提示词 |
| [`docs/`](docs) | 功能说明与版本记录 |

</details>

## 一起让她更好

欢迎在 [Issues](https://github.com/cm-ysqf/Plana_Alive/issues) 提交建议或问题。反馈时注明**版本、Windows 版本、复现步骤和预期结果**；必要时附上应用内导出的诊断日志，并检查其中没有私人信息。

预发布开发在 `Pre-Release` 分支进行。提交改动前，请运行相关检查，并说明改动对角色交互、语音或窗口行为的影响。

<div align="center">

**让陪伴，留在日常里。**

</div>
