import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'));

export function releaseMetadata(root = projectRoot, ref = '') {
  const version = readJson(path.join(root, 'package.json')).version;
  const semver = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([\dA-Za-z-]+(?:\.[\dA-Za-z-]+)*))?(?:\+([\dA-Za-z-]+(?:\.[\dA-Za-z-]+)*))?$/;
  const match = typeof version === 'string' && version.match(semver);
  if (!match || match[4]?.split('.').some(part => /^0\d+$/.test(part))) {
    throw new Error(`Invalid desktop version: ${version}`);
  }
  const cargoPackage = fs.readFileSync(path.join(root, 'src-tauri/Cargo.toml'), 'utf8')
    .match(/^\[package\]\s*\r?\n([\s\S]*?)(?=^\[|$(?![\s\S]))/m)?.[1];
  const cargoVersion = cargoPackage?.match(/^version\s*=\s*"([^"]+)"/m)?.[1];
  const cargoLock = fs.readFileSync(path.join(root, 'src-tauri/Cargo.lock'), 'utf8');
  const cargoLockedVersion = cargoLock.split('[[package]]')
    .find(block => /^name = "plana-alive-next"$/m.test(block))?.match(/^version = "([^"]+)"/m)?.[1];
  const lock = readJson(path.join(root, 'package-lock.json'));
  const versions = {
    'package-lock.json': lock.version,
    'package-lock.json packages[""]': lock.packages?.['']?.version,
    'src-tauri/tauri.conf.json': readJson(path.join(root, 'src-tauri/tauri.conf.json')).version,
    'src-tauri/Cargo.toml': cargoVersion,
    'src-tauri/Cargo.lock': cargoLockedVersion,
    '../package.json nativeVersion': readJson(path.join(root, '../package.json')).nativeVersion,
  };
  for (const [file, actual] of Object.entries(versions)) {
    if (actual !== version) throw new Error(`Version mismatch: ${file} has ${actual}, expected ${version}`);
  }
  const tag = `v${version}`;
  if (ref.startsWith('refs/tags/') && ref !== `refs/tags/${tag}`) {
    throw new Error(`Tag ${ref.slice('refs/tags/'.length)} does not match desktop version ${tag}`);
  }
  return {version, tag, prerelease: Boolean(match[4]), asset_name: `PlanaAlive-${version}-Next.exe`};
}

export function packageRelease(root = projectRoot, targetDirectory = process.env.CARGO_TARGET_DIR, ref = '') {
  const metadata = releaseMetadata(root, ref);
  const target = targetDirectory
    ? path.resolve(root, 'src-tauri', targetDirectory)
    : path.join(root, 'src-tauri/target');
  const source = path.join(target, 'x86_64-pc-windows-msvc/release/plana-alive-next.exe');
  const bytes = fs.readFileSync(source);
  const peOffset = bytes.length >= 64 ? bytes.readUInt32LE(0x3c) : -1;
  if (peOffset < 64 || peOffset > bytes.length - 6 || bytes.toString('ascii', 0, 2) !== 'MZ'
      || bytes.toString('ascii', peOffset, peOffset + 4) !== 'PE\0\0'
      || bytes.readUInt16LE(peOffset + 4) !== 0x8664) {
    throw new Error('Release binary is not a Windows x64 PE executable');
  }
  const output = path.join(root, 'release');
  fs.mkdirSync(output, {recursive: true});
  fs.writeFileSync(path.join(output, metadata.asset_name), bytes);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  fs.writeFileSync(path.join(output, 'SHA256SUMS'), `${sha256}  ${metadata.asset_name}\n`);
  return {...metadata, sha256, bytes: bytes.length};
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const command = process.argv[2];
  if (!['check', 'package'].includes(command)) throw new Error('Usage: node scripts/windows-release.mjs check|package');
  const ref = process.env.GITHUB_REF ?? '';
  const result = command === 'package'
    ? packageRelease(projectRoot, process.env.CARGO_TARGET_DIR, ref)
    : releaseMetadata(projectRoot, ref);
  if (process.env.GITHUB_OUTPUT) {
    fs.appendFileSync(process.env.GITHUB_OUTPUT, Object.entries(result).map(([key, value]) => `${key}=${value}\n`).join(''));
  }
  console.log(JSON.stringify(result, null, 2));
}
