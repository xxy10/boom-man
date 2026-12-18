import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DIST = path.join(ROOT, 'dist');
const WEB_ENTRIES = ['index.html', 'src', 'vendor'];

/** Copy only the runtime web bundle into dist/. */
export function buildWeb() {
  fs.rmSync(DIST, { recursive: true, force: true });
  fs.mkdirSync(DIST, { recursive: true });
  let files = 0;
  for (const entry of WEB_ENTRIES) {
    const from = path.join(ROOT, entry);
    if (!fs.existsSync(from)) throw new Error(`missing web entry: ${entry}`);
    const to = path.join(DIST, entry);
    fs.cpSync(from, to, { recursive: true });
    files += countFiles(to);
  }
  const bytes = dirSize(DIST);
  console.log(`[web] dist/ ready: ${files} files, ${(bytes / 1024 / 1024).toFixed(2)} MB`);
  return { dist: DIST, files, bytes };
}

export function countFiles(dir) {
  const st = fs.statSync(dir);
  if (st.isFile()) return 1;
  let n = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    n += entry.isDirectory() ? countFiles(p) : 1;
  }
  return n;
}

export function dirSize(dir) {
  let n = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    n += entry.isDirectory() ? dirSize(p) : fs.statSync(p).size;
  }
  return n;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  buildWeb();
}
