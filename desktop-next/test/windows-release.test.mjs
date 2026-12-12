import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {releaseMetadata, packageRelease} from '../scripts/windows-release.mjs';

function fixture(t, version = '0.4.0-alpha.47') {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'plana-release-'));
  t.after(() => fs.rmSync(directory, {recursive: true, force: true}));
  const root = path.join(directory, 'desktop-next');
  fs.mkdirSync(path.join(root, 'src-tauri'), {recursive: true});
  fs.writeFileSync(path.join(directory, 'package.json'), JSON.stringify({nativeVersion: version}));
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({version}));
  fs.writeFileSync(path.join(root, 'package-lock.json'), JSON.stringify({version, packages: {'': {version}}}));
  fs.writeFileSync(path.join(root, 'src-tauri/tauri.conf.json'), JSON.stringify({version}));
  fs.writeFileSync(path.join(root, 'src-tauri/Cargo.toml'), `[package]\nname = "plana-alive-next"\nversion = "${version}"\n\n[dependencies]\n`);
  fs.writeFileSync(path.join(root, 'src-tauri/Cargo.lock'), `version = 4\n[[package]]\nname = "plana-alive-next"\nversion = "${version}"\n`);
  return root;
}

test('release tags match every native version and identify stable and prerelease builds', t => {
  const preview = fixture(t);
  assert.deepEqual(releaseMetadata(preview, 'refs/tags/v0.4.0-alpha.47'), {
    version: '0.4.0-alpha.47', tag: 'v0.4.0-alpha.47', prerelease: true,
    asset_name: 'PlanaAlive-0.4.0-alpha.47-Next.exe',
  });
  assert.equal(releaseMetadata(fixture(t, '1.2.3'), 'refs/heads/main').prerelease, false);
  assert.throws(() => releaseMetadata(preview, 'refs/tags/v0.4.0-alpha.48'), /does not match/);
  for (const version of ['1.02.3', '1.2.3-alpha.01', '1.2.3\nasset_name=bad']) {
    assert.throws(() => releaseMetadata(fixture(t, version), ''), /Invalid desktop version/);
  }
});

test('stale source versions and lockfiles stop a release before compilation', t => {
  for (const file of ['package-lock.json', 'src-tauri/tauri.conf.json', 'src-tauri/Cargo.toml', 'src-tauri/Cargo.lock', '../package.json']) {
    const root = fixture(t);
    const target = path.join(root, file);
    fs.writeFileSync(target, fs.readFileSync(target, 'utf8').replaceAll('0.4.0-alpha.47', '0.4.0-alpha.46'));
    assert.throws(() => releaseMetadata(root, ''), /Version mismatch/);
  }
});

test('packaging preserves executable bytes and emits a portable SHA256SUMS file', t => {
  const root = fixture(t);
  const target = path.join(root, 'custom-target');
  const source = path.join(target, 'x86_64-pc-windows-msvc/release/plana-alive-next.exe');
  fs.mkdirSync(path.dirname(source), {recursive: true});
  const bytes = Buffer.alloc(128);
  bytes.write('MZ');
  bytes.writeUInt32LE(64, 0x3c);
  bytes.write('PE\0\0', 64);
  bytes.writeUInt16LE(0x8664, 68);
  fs.writeFileSync(source, bytes);
  const result = packageRelease(root, target);
  assert.throws(() => packageRelease(root, target, 'refs/tags/v0.4.0-alpha.48'), /does not match/);
  assert.deepEqual(fs.readFileSync(path.join(root, 'release', result.asset_name)), bytes);
  assert.equal(fs.readFileSync(path.join(root, 'release/SHA256SUMS'), 'utf8'), `${createHash('sha256').update(bytes).digest('hex')}  ${result.asset_name}\n`);
  bytes.writeUInt16LE(0x14c, 68); // An x86 build must not be published as x64.
  fs.writeFileSync(source, bytes);
  assert.throws(() => packageRelease(root, target), /not a Windows x64 PE/);
  fs.writeFileSync(source, 'not an executable');
  assert.throws(() => packageRelease(root, target), /not a Windows x64 PE/);
});
