// Stand-ins for the Mac's own commands, so the installer can be rehearsed anywhere without touching an installed app.
import fs from 'node:fs';
import path from 'node:path';

export const ID = 'local.ai-command-center', APP = 'AI Command Center.app';
/** A finished app. What a Mac keeps in its plist format is JSON here. */
export function makeApp(at, version, id = ID) {
  for (const d of ['Contents/MacOS', 'Contents/Helpers', 'Contents/Resources/engine']) fs.mkdirSync(path.join(at, d), { recursive: true });
  fs.writeFileSync(path.join(at, 'Contents', 'Info.plist'), JSON.stringify({ CFBundleIdentifier: id, CFBundleShortVersionString: version }));
  fs.writeFileSync(path.join(at, 'Contents', 'MacOS', 'AI Command Center'), 'app');
  fs.writeFileSync(path.join(at, 'Contents', 'Resources', 'engine', 'package.json'), JSON.stringify({ name: 'ai-command-center', version }));
  return at;
}
/** What stands in app.zip here instead of a packed app: which one it is. */
export const packed = (version, id = ID) => JSON.stringify({ id, version });
export const versionAt = (app) => { try { return JSON.parse(fs.readFileSync(path.join(app, 'Contents', 'Info.plist'), 'utf8')).CFBundleShortVersionString; } catch { return null; } };

/** Puts the stand-ins in `dir`. deny: a file that, while it exists, makes macOS refuse to touch installed apps: 'out' or 'in'. */
export function fakeMac(dir) {
  const bin = path.join(dir, 'mac-bin'), log = path.join(dir, 'mac.log'), deny = path.join(dir, 'deny'), broken = path.join(dir, 'broken-signature'), signing = path.join(dir, 'while-signing');
  fs.mkdirSync(bin, { recursive: true });
  const put = (name, text) => fs.writeFileSync(path.join(bin, name), text, { mode: 0o755 });
  const sh = (text) => `#!/bin/bash\n${text}\n`;
  put('uname', sh('[ "$1" = -m ] && echo arm64 || echo Darwin'));
  put('sw_vers', sh('echo 15.6'));
  put('curl', sh(`echo "curl $*" >> "${log}"; exit 1`));
  put('open', sh(`echo "open $*" >> "${log}"`));
  put('codesign', sh(`echo "codesign $*" >> "${log}"; if [ -e "${signing}" ]; then mv "${signing}" "${signing}.now"; bash "${signing}.now" > /dev/null 2>&1 & sleep 0.3; fi; [ "$1" = --verify ] && [ -e "${broken}" ] && exit 1; exit 0`));
  put('ditto', sh(`read -r D < "$3" || true; A="$4/${APP}/Contents"; mkdir -p "$A/MacOS"; node -e 'const d = JSON.parse(process.argv[1]); require("fs").writeFileSync(process.argv[2], JSON.stringify({ CFBundleIdentifier: d.id, CFBundleShortVersionString: d.version }))' "$D" "$A/Info.plist"`));
  put('mv', sh(`D="$(cat "${deny}" 2>/dev/null)"
if [ "$D" = out ] && [[ "$1" == */Applications/AI* ]]; then exit 1; fi
if [ "$D" = in ] && [[ "$2" == */Applications/AI* ]] && [[ "$1" != *.old ]]; then mkdir -p "$2/Contents"; exit 1; fi
exec /bin/mv "$@"`));
  put('plutil', `#!${process.execPath}
const fs = require('fs'), [what, key, , value] = process.argv.slice(2), file = process.argv.at(-1), d = JSON.parse(fs.readFileSync(file, 'utf8'));
if (what === '-extract') { if (!(key in d)) process.exit(1); console.log(d[key]); process.exit(); }
if (what === '-replace') d[key] = value; else if (what === '-remove') { if (!(key in d)) process.exit(1); delete d[key]; } else process.exit();
fs.writeFileSync(file, JSON.stringify(d));
`);
  return { path: `${bin}${path.delimiter}${process.env.PATH}`, deny: (how) => (how ? fs.writeFileSync(deny, how) : fs.rmSync(deny, { force: true })), whileSigning: (script) => fs.writeFileSync(signing, script), breakSignature: (on) => (on ? fs.writeFileSync(broken, '') : fs.rmSync(broken, { force: true })), log: () => { try { return fs.readFileSync(log, 'utf8'); } catch { return ''; } }, clear: () => fs.rmSync(log, { force: true }) };
}
