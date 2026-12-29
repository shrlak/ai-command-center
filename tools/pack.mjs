// Packs the zip that a release carries: dist/ai-command-center-<version>.zip
// It holds the finished app (app.zip, from tools/build-app.sh) and what installs it.
// The same files always give the same zip. --tag v1.2.0 stops if the tag and package.json disagree.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { zip } from './zip.mjs';

const KEEP = ['CHANGELOG.md', 'README.md', 'app.zip', 'install.sh', 'package.json', 'tools/build-dmg.sh', 'tools/dmg'];
// Versions before 3.0 look for these files before they take a new version. Nothing uses what's in them.
const OLD = ['app/main.mjs', 'server/index.mjs', 'web/index.html', 'node_modules/htm/package.json'];
const SKIP = /^(\.mf|\.bin|\.DS_Store|\.package-lock\.json)$|\.log$/;
const PRIVATE = /^(\.env(\..*)?|settings\.json|\.npmrc|\.netrc|id_[a-z0-9]+)$|\.(pem|key|p12|db|sqlite)$/i;

const root = path.resolve(process.argv.find((a, i) => process.argv[i - 1] === '--root') || path.join(import.meta.dirname, '..'));
const { name, version } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const stop = (why) => { console.error(why); process.exit(1); };
const tag = process.argv.find((a, i) => process.argv[i - 1] === '--tag');
if (!/^\d+\.\d+\.\d+$/.test(version)) stop(`The version in package.json has to look like 1.2.0, not ${version}.`);
if (tag !== undefined && tag !== `v${version}`) stop(`The tag is ${tag}, but package.json says ${version}.`);

const files = [];
function add(p) {
  const full = path.join(root, p), s = fs.lstatSync(full);
  if (s.isSymbolicLink()) stop(`${p} is a link. A release holds only real files.`);
  if (s.isDirectory()) { for (const n of fs.readdirSync(full).sort()) if (!SKIP.test(n)) add(`${p}/${n}`); return; }
  // The app's own code never uses these names, so something private slipped in.
  if (PRIVATE.test(path.basename(p))) stop(`${p} looks private, so nothing was packed.`);
  files.push(p);
}
for (const k of KEEP) if (fs.existsSync(path.join(root, k))) add(k); else stop(`${k} is missing.`);

// Everything gets the same time: the last commit's if the build gives it, else the start of 2026.
const at = new Date((Number(process.env.SOURCE_DATE_EPOCH) || Date.UTC(2026, 0, 1) / 1000) * 1000);
const data = zip([...files.map((p) => ({ name: `${name}-${version}/${p}`, data: fs.readFileSync(path.join(root, p)), mode: p === 'install.sh' ? 0o100755 : 0o100644 })), ...OLD.map((p) => ({ name: `${name}-${version}/${p}`, data: '' }))], at);

const dist = path.resolve(process.argv.find((a, i) => process.argv[i - 1] === '--out') || path.join(root, 'dist')), out = path.join(dist, `${name}-${version}.zip`);
fs.mkdirSync(dist, { recursive: true });
fs.writeFileSync(`${out}.new`, data);
fs.renameSync(`${out}.new`, out);
// What's new in this version, for the release's text.
const news = fs.readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8').split(/^## /m).find((s) => s.startsWith(`${version}\n`))?.slice(version.length).trim();
if (!news) stop(`CHANGELOG.md doesn't say what's new in ${version}.`);
fs.writeFileSync(path.join(dist, 'notes.md'), `${news}\n`);
console.log(`${out}\n${files.length} files, ${data.length} bytes\nsha256 ${createHash('sha256').update(data).digest('hex')}`);
