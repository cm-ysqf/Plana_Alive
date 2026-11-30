# 云端传输加密（HTTPS）

## 现状

Windows 与 Android 客户端都以明文 HTTP 连接云端。聊天内容、对话历史、开启后的窗口文字、反馈和会话 Cookie 在网络上可被同一链路的人读取；对方还能伪造 `/api/chat` 响应，例如加入本机助手的 `tools`。

更新包不受影响：更新清单有 Ed25519 签名，安装包和补丁另有 SHA256 校验。

## 客户端已就绪的部分

`desktop/ui/cloud-tls.js` 提供证书固定。`desktop/main.cjs` 中两项配置：

- `CLOUD`：改为 `https://...` 后启用 HTTPS。
- `CLOUD_CERTIFICATE_SHA256`：要固定的证书指纹列表。为空时使用系统 CA 校验（适合以后改用正规证书和域名）；填写后只接受列表中的证书，可同时放两个指纹用于换证书过渡。

所有云端请求（聊天、TTS、展示页代理、反馈、硬件统计、更新检查）都经过同一个 `cloudSession`，配置一处即可。保持 `http://` 时行为与现在完全一致。

## 启用步骤

1. 在服务器生成证书。不需要域名，但必须带 IP SAN，否则 Android 的主机名校验不会通过：

   ```bash
   openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -days 3650 -nodes -keyout server.key -out server.crt -subj "/CN=plana-cloud" -addext "subjectAltName=IP:8.156.38.132"
   ```

2. 在现有服务前用 nginx 或 Caddy 以该证书监听 443，转发到原服务；旧的 HTTP 入口在过渡期保留给未升级的客户端。
3. 取指纹：`openssl x509 -in server.crt -noout -fingerprint -sha256`，把冒号分隔的结果原样填进 `CLOUD_CERTIFICATE_SHA256`。
4. Windows：`CLOUD` 改为 `https://8.156.38.132`。
5. Android：把 `server.crt` 放到 `app/src/main/res/raw/plana_cloud.crt`，`PetSession.CLOUD` 改为 `https://8.156.38.132`，`network_security_config.xml` 中该 IP 的配置改为：

   ```xml
   <domain-config cleartextTrafficPermitted="false">
       <domain includeSubdomains="false">8.156.38.132</domain>
       <trust-anchors><certificates src="@raw/plana_cloud" /></trust-anchors>
   </domain-config>
   ```

6. 服务端 Cookie 加 `Secure`；客户端基本升级完成后关闭 HTTP 入口。

## 注意

- 私钥 `server.key` 只留在服务器上，不要提交到仓库。
- 换证书前先发布同时固定新旧两个指纹的客户端，再更换服务器证书，否则未升级的客户端会连不上。
- Windows 端的证书固定只比对指纹，不检查有效期；Android 端由系统按信任锚校验，到期前需按上一条换证书。
