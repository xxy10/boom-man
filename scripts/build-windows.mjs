// Build a portable, directly runnable BLASTBOUND folder for Windows x64.
//
// It downloads the Electron runtime from the npmmirror binary mirror (the
// official GitHub release host is not reachable in every environment), trims
// unused locales/licences, embeds the icon and version info, and creates a zip.
//
// Usage: node scripts/build-windows.mjs [--skip-zip] [--electron-zip <path>]
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { spawnSync } from 'node:child_process';
import { ROOT, DIST, buildWeb, countFiles, dirSize } from './build-web.mjs';

const ELECTRON_VERSION = '28.3.3';
const APP_VERSION = '1.0.0';
const PRODUCT = 'BLASTBOUND';
const OUT_NAME = `${PRODUCT}-win32-x64`;

const args = process.argv.slice(2);
const skipZip = args.includes('--skip-zip');
const zipArgIdx = args.indexOf('--electron-zip');
const customZip = zipArgIdx >= 0 ? args[zipArgIdx + 1] : null;

const CACHE = path.join(ROOT, '.tooling', 'cache');
const ZIP = customZip ? path.resolve(ROOT, customZip) : path.join(CACHE, `electron-v${ELECTRON_VERSION}-win32-x64.zip`);
const BUILD = path.join(ROOT, 'build');
const RUNTIME = path.join(BUILD, 'electron-runtime');
const RCEDIT_DIR = path.join(BUILD, 'rcedit');
const RELEASE = path.join(ROOT, 'release');
const OUT = path.join(RELEASE, OUT_NAME);
const KEEP_LOCALES = new Set(['en-US.pak', 'zh-CN.pak', 'zh-TW.pak']);
const MIRROR = `https://registry.npmmirror.com/-/binary/electron/v${ELECTRON_VERSION}/electron-v${ELECTRON_VERSION}-win32-x64.zip`;
// Windows ships bsdtar in System32. Git Bash's GNU tar misreads "C:\..." as a
// remote host, so always call the Windows binary by absolute path.
const TAR = process.platform === 'win32'
  ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe')
  : 'tar';

function run(cmd, argv, opts = {}) {
  const r = spawnSync(cmd, argv, { stdio: 'inherit', ...opts });
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error(`${cmd} exited with ${r.status}`);
}

function copyFiltered(src, dest) {
  fs.cpSync(src, dest, {
    recursive: true,
    filter: (from) => {
      const rel = path.relative(src, from);
      if (!rel) return true;
      if (rel === 'resources' || rel.startsWith('resources' + path.sep)) return false;
      if (rel.startsWith('locales' + path.sep)) return KEEP_LOCALES.has(path.basename(from));
      if (rel === 'LICENSES.chromium.html') return false;
      return true;
    }
  });
}

async function ensureElectronZip() {
  if (fs.existsSync(ZIP) && fs.statSync(ZIP).size > 50 * 1024 * 1024) {
    console.log(`[electron] using ${ZIP}`);
    return;
  }
  if (customZip) throw new Error(`--electron-zip not found or incomplete: ${ZIP}`);
  fs.mkdirSync(CACHE, { recursive: true });
  const tmp = ZIP + '.part';
  console.log(`[electron] downloading ${MIRROR}`);
  const res = await fetch(MIRROR, { redirect: 'follow' });
  if (!res.ok || !res.body) throw new Error(`download failed: HTTP ${res.status}`);
  await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(tmp));
  const size = fs.statSync(tmp).size;
  if (size < 50 * 1024 * 1024) throw new Error(`download looks incomplete: ${size} bytes`);
  fs.renameSync(tmp, ZIP);
  const hash = crypto.createHash('sha256').update(fs.readFileSync(ZIP)).digest('hex');
  console.log(`[electron] cached ${(size / 1024 / 1024).toFixed(1)} MB sha256=${hash}`);
}

function extract(zip, dest) {
  fs.rmSync(dest, { recursive: true, force: true });
  fs.mkdirSync(dest, { recursive: true });
  console.log(`[extract] ${path.basename(zip)} -> ${path.relative(ROOT, dest)}`);
  const tar = spawnSync(TAR, ['-xf', zip, '-C', dest], { stdio: 'inherit' });
  if (tar.status === 0) return;
  console.log('[extract] tar failed, falling back to PowerShell Expand-Archive');
  run('powershell', ['-NoProfile', '-Command', `Expand-Archive -LiteralPath '${zip.replace(/'/g, "''")}' -DestinationPath '${dest.replace(/'/g, "''")}' -Force`]);
}

async function ensureRcedit() {
  const exe = path.join(RCEDIT_DIR, 'package', 'bin', 'rcedit-x64.exe');
  if (fs.existsSync(exe)) return exe;
  const tgz = path.join(ROOT, '.tooling', 'rcedit-5.0.2.tgz');
  if (!fs.existsSync(tgz)) {
    fs.mkdirSync(path.dirname(tgz), { recursive: true });
    console.log('[rcedit] downloading from npmmirror');
    const res = await fetch('https://registry.npmmirror.com/rcedit/-/rcedit-5.0.2.tgz', { redirect: 'follow' });
    if (!res.ok || !res.body) throw new Error(`rcedit download failed: HTTP ${res.status}`);
    await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(tgz));
  }
  fs.rmSync(RCEDIT_DIR, { recursive: true, force: true });
  fs.mkdirSync(RCEDIT_DIR, { recursive: true });
  run(TAR, ['-xzf', tgz, '-C', RCEDIT_DIR]);
  if (!fs.existsSync(exe)) throw new Error('rcedit binary missing after extraction');
  return exe;
}

function writePortableReadme() {
  const text = `BLASTBOUND · 爆裂远征  v${APP_VERSION}

启动
  双击 BLASTBOUND.exe 即可运行（免安装，无需浏览器）。
  首次启动若被 Windows SmartScreen 提示，选择“更多信息 → 仍要运行”。

操作
  WASD / 方向键        移动
  鼠标左键             点击寻路 / 拖拽平移视窗
  空格                 放置炸弹
  E                    遥控引爆
  V / C                切换视角 / 镜头回中
  1 2 3                升级选择
  R                    重抽 / 结算后重开
  P / Esc              暂停
  M                    静音
  F11                  全屏
  手柄                 左摇杆/D-Pad 移动，A 炸弹，B 引爆，
                       X 回中，Y 视角，START 暂停，X 重抽

说明
  游戏会优先使用独立显卡，窗口失焦时也不会降频。
  存档不落盘，关闭即结束本次远征。
  本目录可整体复制到任意位置；删除目录即可卸载。

故障排查
  - 若黑屏，请确认显卡驱动支持 DirectX 11 / WebGL2，并尝试更新驱动。
  - 若提示缺少 DLL，请确认压缩包已完整解压，不要直接在压缩包内运行。
`;
  fs.writeFileSync(path.join(OUT, 'README.txt'), text, 'utf8');
}

function makeZip() {
  const zipPath = path.join(RELEASE, `${OUT_NAME}.zip`);
  fs.rmSync(zipPath, { force: true });
  console.log('[zip] compressing portable folder');
  const tar = spawnSync(TAR, ['-a', '-c', '-f', zipPath, '-C', RELEASE, OUT_NAME], { stdio: 'inherit' });
  if (tar.status !== 0) {
    run('powershell', ['-NoProfile', '-Command', `Compress-Archive -Path '${path.join(OUT, '*').replace(/'/g, "''")}' -DestinationPath '${zipPath.replace(/'/g, "''")}' -CompressionLevel Optimal`]);
  }
  console.log(`[zip] ${zipPath} (${(fs.statSync(zipPath).size / 1024 / 1024).toFixed(1)} MB)`);
  return zipPath;
}

async function main() {
  console.log(`[build] ${PRODUCT} ${APP_VERSION} · Electron ${ELECTRON_VERSION} win32-x64`);
  await ensureElectronZip();
  const web = buildWeb();

  // A previous QA launch or an antivirus scan can briefly hold default_app.asar;
  // fall back to a fresh extraction directory instead of failing the build.
  let runtimeDir = RUNTIME;
  try {
    fs.rmSync(runtimeDir, { recursive: true, force: true });
  } catch {
    runtimeDir = `${RUNTIME}-${Date.now()}`;
    console.warn('[extract] previous runtime is locked, using', path.basename(runtimeDir));
  }
  extract(ZIP, runtimeDir);

  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(OUT, { recursive: true });
  copyFiltered(runtimeDir, OUT);

  const exeSrc = path.join(OUT, 'electron.exe');
  const exeDst = path.join(OUT, `${PRODUCT}.exe`);
  if (!fs.existsSync(exeSrc)) throw new Error('electron.exe missing after extraction');
  fs.renameSync(exeSrc, exeDst);

  const appDir = path.join(OUT, 'resources', 'app');
  fs.mkdirSync(appDir, { recursive: true });
  for (const f of ['main.js', 'preload.js', 'package.json', 'icon.png']) {
    fs.copyFileSync(path.join(ROOT, 'desktop', f), path.join(appDir, f));
  }
  fs.cpSync(web.dist, path.join(appDir, 'web'), { recursive: true });

  const rcedit = await ensureRcedit();
  try {
    run(rcedit, [
      exeDst,
      '--set-icon', path.join(ROOT, 'desktop', 'icon.ico'),
      '--set-file-version', `${APP_VERSION}.0`,
      '--set-product-version', `${APP_VERSION}.0`,
      '--set-version-string', 'CompanyName', PRODUCT,
      '--set-version-string', 'FileDescription', 'BLASTBOUND · 爆裂远征',
      '--set-version-string', 'ProductName', PRODUCT,
      '--set-version-string', 'OriginalFilename', `${PRODUCT}.exe`,
      '--set-version-string', 'LegalCopyright', 'BLASTBOUND'
    ]);
    console.log('[icon] exe icon and version info embedded');
  } catch (err) {
    console.warn('[icon] rcedit failed, keeping the default Electron icon:', err.message);
  }

  writePortableReadme();

  const files = countFiles(OUT);
  const bytes = dirSize(OUT);
  console.log(`[build] ${OUT}`);
  console.log(`[build] ${files} files, ${(bytes / 1024 / 1024).toFixed(1)} MB unpacked`);

  if (!skipZip) makeZip();
}

main().catch((err) => {
  console.error('[build] failed:', err);
  process.exit(1);
});
