// 仅在主进程使用。为云端地址提供可选的证书固定，防止同一网络上的人冒充云端。
const crypto = require('node:crypto');

// 统一指纹写法：去掉冒号和空白并转成大写，openssl 输出的格式可以直接粘贴。
const normalize = value => String(value ?? '').replace(/[:\s]/g, '').toUpperCase();

// 返回给 session.setCertificateVerifyProc 使用的校验函数。
// 地址仍是 http://，或者没有配置指纹时返回 null：前者不涉及证书，后者交给系统 CA 正常校验。
// 可以同时固定多个指纹，换证书时让新旧证书并存。
function cloudCertificateVerifier({ origin, fingerprints = [] }) {
  const url = new URL(origin);
  const expected = [].concat(fingerprints).map(normalize).filter(Boolean);
  if (url.protocol !== 'https:' || !expected.length) return null;
  if (expected.some(value => !/^[0-9A-F]{64}$/.test(value))) {
    throw Error('云端证书指纹应为 SHA-256（64 位十六进制，可带冒号）');
  }
  return (request, callback) => {
    // Electron 约定：0 表示接受，-2 表示拒绝，-3 表示沿用 Chromium 自己的校验结果。
    // 云端以外的主机不归这里管。
    if (request.hostname !== url.hostname) return callback(-3);
    let actual = '';
    try {
      actual = normalize(new crypto.X509Certificate(request.certificate.data).fingerprint256);
    } catch {
      // 证书无法解析时 actual 保持为空，下面按不匹配处理。
    }
    callback(expected.includes(actual) ? 0 : -2);
  };
}

module.exports = { cloudCertificateVerifier };
