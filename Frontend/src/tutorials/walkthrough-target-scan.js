import fs from 'node:fs';
import path from 'node:path';

const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', '.git']);
const ID_RE = /["']?(?:data-walkthrough|walkthrough)["']?\s*[:=]\s*["']([^"']+)["']/g;

/** Collect walkthrough ids declared in JSX/JS under a directory tree. */
export function scanWalkthroughIds(rootDir) {
  const ids = new Set();

  function walk(dir) {
    for (const name of fs.readdirSync(dir)) {
      const full = path.join(dir, name);
      let stat;
      try {
        stat = fs.statSync(full);
      } catch {
        continue;
      }
      if (stat.isDirectory()) {
        if (!SKIP_DIRS.has(name)) walk(full);
        continue;
      }
      if (!/\.(jsx?|tsx?)$/.test(name)) continue;
      const text = fs.readFileSync(full, 'utf8');
      ID_RE.lastIndex = 0;
      let match = ID_RE.exec(text);
      while (match) {
        ids.add(match[1]);
        match = ID_RE.exec(text);
      }
    }
  }

  walk(rootDir);
  return ids;
}

/** Scan for `useTourReveal('key'` and walkthrough-context reveal === 'key' patterns. */
export function scanRevealKeys(rootDir) {
  const keys = new Set();
  const tourRe = /useTourReveal\(\s*['"]([^'"]+)['"]/g;
  const ctxRe = /reveal\s*===\s*['"]([^'"]+)['"]/g;

  function walk(dir) {
    for (const name of fs.readdirSync(dir)) {
      const full = path.join(dir, name);
      let stat;
      try {
        stat = fs.statSync(full);
      } catch {
        continue;
      }
      if (stat.isDirectory()) {
        if (!SKIP_DIRS.has(name)) walk(full);
        continue;
      }
      if (!/\.(jsx?|tsx?)$/.test(name)) continue;
      const text = fs.readFileSync(full, 'utf8');
      for (const re of [tourRe, ctxRe]) {
        re.lastIndex = 0;
        let match = re.exec(text);
        while (match) {
          keys.add(match[1]);
          match = re.exec(text);
        }
      }
    }
  }

  walk(rootDir);
  return keys;
}