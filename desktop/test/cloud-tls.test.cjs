const test = require('node:test');
const assert = require('node:assert/strict');
const { cloudCertificateVerifier } = require('../ui/cloud-tls.js');

// 仅供测试的自签证书（IP 127.0.0.1），生成后私钥已丢弃。
const pem = `-----BEGIN CERTIFICATE-----
MIIBkDCCATagAwIBAgIURx0G5t2f8wj96GRQ/yzGSYxCeL8wCgYIKoZIzj0EAwIw
FTETMBEGA1UEAwwKcGxhbmEtdGVzdDAeFw0yNjExMzAxMTQ3NDVaFw0zNjExMjcx
MTQ3NDVaMBUxEzARBgNVBAMMCnBsYW5hLXRlc3QwWTATBgcqhkjOPQIBBggqhkjO
PQMBBwNCAAS14mMvaaClugCX73dxDPb07WhmoX2uEN/4sbitmVtoKlpiqyWIF47/
1HHeFwHK0o4oLvE0h9nLJJhs5QPUyq/Ho2QwYjAdBgNVHQ4EFgQULqtbVgZ7uKaw
Wf/HBqeF6FXg4ZgwHwYDVR0jBBgwFoAULqtbVgZ7uKawWf/HBqeF6FXg4ZgwDwYD
VR0TAQH/BAUwAwEB/zAPBgNVHREECDAGhwR/AAABMAoGCCqGSM49BAMCA0gAMEUC
ICeMTPZ8mgfnZJ1/bj0v6C0qIuu9/hVPQmFeYYImu4XdAiEA1GDj3eG26CL3an1I
5TBJgYfcG3fbfYCnEU2UXK4Tw3M=
-----END CERTIFICATE-----`;
// 与 `openssl x509 -noout -fingerprint -sha256` 的输出完全一致。
const fingerprint = 'FB:9D:EB:AE:D0:58:F6:EA:4A:B3:0A:98:93:16:66:99:FA:B5:4F:11:0C:00:16:B7:CD:BC:DF:C3:E3:C8:C3:14';

const verify = (verifier, request) => new Promise(resolve => verifier(request, resolve));
const request = (hostname, data = pem) => ({ hostname, certificate: { data } });

// 默认配置（http:// 或未填指纹）不接管证书校验；指纹格式错误时直接报错。
test('plain HTTP or no pinned fingerprint keeps the existing behaviour', () => {
  assert.equal(cloudCertificateVerifier({ origin: 'http://8.156.38.132', fingerprints: [fingerprint] }), null);
  assert.equal(cloudCertificateVerifier({ origin: 'https://8.156.38.132', fingerprints: [] }), null);
  assert.equal(cloudCertificateVerifier({ origin: 'https://8.156.38.132', fingerprints: [''] }), null);
  assert.throws(() => cloudCertificateVerifier({ origin: 'https://8.156.38.132', fingerprints: ['sha256 Fingerprint=' + fingerprint] }), /SHA-256/);
});

// 云端主机只接受被固定的证书；其他主机沿用 Chromium 的校验结果。
test('only a pinned certificate is accepted for the cloud host; other hosts keep normal validation', async () => {
  const verifier = cloudCertificateVerifier({ origin: 'https://127.0.0.1', fingerprints: [fingerprint] });
  assert.equal(await verify(verifier, request('127.0.0.1')), 0);
  assert.equal(await verify(verifier, request('127.0.0.1', 'not a certificate')), -2);
  assert.equal(await verify(verifier, request('example.com')), -3);

  const wrong = cloudCertificateVerifier({ origin: 'https://127.0.0.1', fingerprints: ['00'.repeat(32)] });
  assert.equal(await verify(wrong, request('127.0.0.1')), -2);
});

// 指纹不区分大小写、可不带冒号；同时固定两个指纹时，任一匹配即可（用于换证书）。
test('fingerprints are case and separator insensitive, and two can be pinned for rotation', async () => {
  const plain = fingerprint.replaceAll(':', '').toLowerCase();
  const verifier = cloudCertificateVerifier({ origin: 'https://127.0.0.1', fingerprints: ['11'.repeat(32), plain] });
  assert.equal(await verify(verifier, request('127.0.0.1')), 0);
});
