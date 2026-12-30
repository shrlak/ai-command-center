// What a chat refers to: websites, papers and files, and BibTeX from a stand-in for doi.org.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import { SLOW, app, tmp, until } from './helper.mjs';

process.env.ACC_DOI_WAIT = String(300 * SLOW);
const a = await app(), { DELAY, DOIS } = await import('../demo/fake-apis.mjs'), { BIBS } = await import('../demo/things.mjs');
const { trimmed, webAddress } = await import('../server/cites.mjs'), { upsertChat, addMessages, summarize } = await import('../server/store.mjs'), { startBackground } = await import('../server/index.mjs');
startBackground(); await until(async () => (await a.get('chats?limit=200')).counts.all >= 20);
const enc = encodeURIComponent; let n = 0;
const chat = (texts, more = {}) => { const id = `chatgpt-export:cites-${++n}`; upsertChat({ id, provider: 'chatgpt', source: 'chatgpt-export', nativeId: `cites-${n}`, title: 'Sources', createdAt: 1, updatedAt: Date.now(), ...more }); addMessages(id, texts.map((text, i) => ({ mid: `m${i}`, role: i % 2 ? 'assistant' : 'user', text, ts: i + 1 }))); summarize(id); return id; };
const of = (id) => a.get(`sources?id=${enc(id)}`), from = (...texts) => of(chat(['Which sources?', ...texts]));

test('the end of an address: the sentence’s own signs go, the address’s own brackets stay', () => {
  for (const [s, to] of [['https://a.org/x.', 'https://a.org/x'], ['https://a.org/Stress_(mechanics)', 'https://a.org/Stress_(mechanics)'], ['https://a.org/Stress_(mechanics)).', 'https://a.org/Stress_(mechanics)'], ['https://a.org/x)**,', 'https://a.org/x'], ['https://a.org/x?y=1!”', 'https://a.org/x?y=1'], ['https://a.org/x/', 'https://a.org/x/'], ['', '']]) assert.equal(trimmed(s), to);
  for (const s of ['http://localhost:4820/x', 'http://127.0.0.1/', 'http://2130706433/', 'http://192.168.1.4/a', 'http://10.0.0.1', 'http://172.20.1.1/', 'http://100.100.1.1/', 'http://169.254.169.254/latest', 'http://printer.local/', 'http://nas/', 'http://[::1]/', 'http://wiki.internal/x', 'https://me:secret@a.org/', 'ftp://a.org/x', 'https://', 'http://localhost./x']) assert.equal(webAddress(s), null, s);
  assert.equal(webAddress('https://a.org/x?utm_source=chatgpt.com&id=7&fbclid=abc#:~:text=hello').href, 'https://a.org/x?id=7'); assert.equal(webAddress('https://a.org에서').href, 'https://a.org/'); assert.equal(webAddress('http://172.32.0.1/').hostname, '172.32.0.1');
});

test('links: Markdown, bare and in notes, each page once, with the best name', async () => {
  const s = await from('See [Second moment of area](https://en.wikipedia.org/wiki/Second_moment_of_area?utm_source=chatgpt.com) and [1](https://www.nist.gov/si/).', 'More?',
    'Again https://en.wikipedia.org/wiki/Second_moment_of_area, (https://en.wikipedia.org/wiki/Stress_(mechanics)), <https://nist.gov/si> and **https://a.example.com/b?q=1**.\n\n| Site | Link |\n|---|---|\n| x | https://table.example.com/y |\n\n[note]: https://notes.example.com/z "A note"\n\n![A valve](https://pictures.example.com/v.png) [nist.gov](http://nist.gov/si/#top)\n\n```\ncurl https://code.example.com/x\n```\nLocal: http://localhost:3000/a and [router](http://192.168.0.1/).');
  assert.deepEqual(s.links.map((l) => [l.host, l.title, l.count, l.message]), [['en.wikipedia.org', 'Second moment of area', 2, 'm1'], ['nist.gov', null, 3, 'm1'], ['notes.example.com', 'A note', 1, 'm3'], ['en.wikipedia.org', null, 1, 'm3'], ['a.example.com', null, 1, 'm3'], ['table.example.com', null, 1, 'm3']]);
  assert.equal(s.links[0].url, 'https://en.wikipedia.org/wiki/Second_moment_of_area'); assert.equal(s.links[3].url, 'https://en.wikipedia.org/wiki/Stress_(mechanics)'); assert.deepEqual([s.papers, s.files], [[], []]);
});

test('papers: DOIs in every shape and arXiv, each once', async () => {
  const s = await from('[Buckling of tubes](https://doi.org/10.1016/0022-4073(95)00001-1). DOI: 10.1021/ACS.nanolett.5b01234; again https://dx.doi.org/10.1021/acs.nanolett.5b01234, and [ACS](https://pubs.acs.org/doi/full/10.1021/acs.nanolett.5b01234).', 'And?',
    '[Attention](https://arxiv.org/abs/1706.03762v5), arXiv:1706.03762, https://arxiv.org/pdf/2301.01234.pdf, arXiv:hep-th/9901001. Version 10.15.7 and 10.5/3 are no papers. (doi:10.1002/(SICI)1097-0258(19980815)17:15<1661::AID-SIM968>3.0.CO;2-2)\n```\ndoi = "10.9999/in-code"\n```');
  assert.deepEqual(s.papers.map((p) => [p.doi, p.title, p.message]), [['10.1016/0022-4073(95)00001-1', 'Buckling of tubes', 'm1'], ['10.1021/acs.nanolett.5b01234', 'ACS', 'm1'], ['10.48550/arXiv.1706.03762', 'Attention', 'm3'], ['10.48550/arXiv.2301.01234', null, 'm3'], ['10.1002/(SICI)1097-0258(19980815)17:15', null, 'm3'], ['10.48550/arXiv.hep-th/9901001', null, 'm3']]);
  assert.deepEqual(s.links, []); assert.equal(s.papers[0].url, 'https://doi.org/10.1016/0022-4073(95)00001-1');
});

test('files: whole paths, names in the chat’s folder, attachments, and nobody looks where macOS would ask', async () => {
  const dir = path.join(tmp(), 'work'); fs.mkdirSync(path.join(dir, 'src'), { recursive: true }); fs.writeFileSync(path.join(dir, 'src', 'main.c'), 'x'); fs.writeFileSync(path.join(dir, 'my notes.md'), 'x');
  const up = await a.raw('POST', '/api/attach', { body: 'a,b\n', headers: { 'x-command-center': '1', 'x-file-name': 'values.csv' } });
  const id = chat([`Look.\n\nAttached files:\n- ${up.json.path}`, `Changed \`src/main.c:12\`, \`my notes.md\` and \`src/gone.c\`. \`np.array\`, \`1.5\`, \`os.path\`, \`rm -rf /tmp/x.txt\` and \`Array.from\` are none. [The data](${dir}/out%201.csv), [Notes](file://${dir}/my%20notes.md), ${dir}/src/main.c. and [a page](https://a.example.com/x.pdf).`], { cwd: dir });
  assert.deepEqual((await of(id)).files.map((f) => [f.path, f.name, f.there, f.message]), [[up.json.path, 'values.csv', true, 'm0'], [`${dir}/out 1.csv`, 'out 1.csv', false, 'm1'], [`${dir}/my notes.md`, 'my notes.md', true, 'm1'], [`${dir}/src/main.c`, 'main.c', true, 'm1']]);
  process.env.ACC_GUARD = '1'; after(() => { delete process.env.ACC_GUARD; });
  const { execFileSync } = await import('node:child_process'), out = execFileSync(process.execPath, ['--no-warnings', '--input-type=module', '-e', `
    const { watchDisk } = await import(${JSON.stringify(path.join(import.meta.dirname, 'helper.mjs'))}); const { HOME } = await import(${JSON.stringify(path.join(import.meta.dirname, '../server/config.mjs'))});
    const { upsertChat, addMessages } = await import(${JSON.stringify(path.join(import.meta.dirname, '../server/store.mjs'))}), { sourcesOf } = await import(${JSON.stringify(path.join(import.meta.dirname, '../server/cites.mjs'))});
    upsertChat({ id: 'g', provider: 'claude', source: 'claude-code', nativeId: 'g', cwd: HOME + '/Documents/lab' }); addMessages('g', [{ mid: 'a', role: 'assistant', text: 'See \`report.md\`, ~/Desktop/plan.pdf and /Volumes/Stick/a.csv.' }]);
    const asked = watchDisk(), r = sourcesOf('g'); console.log(JSON.stringify([r.files.map((f) => [f.path.replace(HOME, '~'), f.there]), asked.filter((p) => /Documents|Desktop|Volumes/.test(p))])); process.exit(0);`], { encoding: 'utf8', env: { ...process.env, ACC_HOME: path.join(tmp(), 'home') } });
  assert.deepEqual(JSON.parse(out.split('\n').find((l) => l.startsWith('[['))), [[['~/Documents/lab/report.md', null], ['~/Desktop/plan.pdf', null], ['/Volumes/Stick/a.csv', null]], []]);
});

test('sources of the sample, of a group, of nothing, and of a chat that’s gone', async () => {
  const c = (await a.get('chats?limit=200')).chats.find((x) => x.title === 'Compare beam cross-sections'), s = await of(c.id); assert.deepEqual(s.links.map((l) => l.title), ['Second moment of area', 'Buckling']); assert.deepEqual(s.papers.map((p) => p.doi), ['10.5555/12345678']);
  const g = (await a.get('rooms')).find((r) => r.title.startsWith('Name ideas')); assert.deepEqual(await of(`room:${g.id}`), { links: [], papers: [], files: [] }); assert.deepEqual(await of(g.id), { links: [], papers: [], files: [] }); await assert.rejects(of('nope'), /no longer exists/);
  // Nothing in a message may hold everything else up.
  const t = performance.now(); await from(`${'['.repeat(20_000)}${'](('.repeat(5000)}`, 'x', `${'`'.repeat(9999)}${' /a'.repeat(9999)}`, 'x', `https://${'a('.repeat(9999)}`, 'x', '- /'.repeat(9999)); assert.ok(performance.now() - t < 2000 * SLOW, `${performance.now() - t}`);
});

test('BibTeX: only asked when you want it, kept, and what failed is named', async () => {
  assert.equal(DOIS.length, 0, 'nobody was asked before'); BIBS['10.5555/two'] = '@article{Sample_2025, title={Another {X}-ray one}, year={2025} }'; BIBS['10.5555/page'] = '<html>Sign in</html>'; BIBS['10.5555/a(b)c;d'] = '@book{Odd_1999, title="Odd"}';
  const r = await a.post('sources/bib', { dois: ['https://doi.org/10.5555/12345678', '10.5555/TWO'.toLowerCase(), '10.5555/12345678', '10.5555/nowhere', '10.5555/page', 'hello', '10.5555/a(b)c;d'] });
  assert.match(r.bib, /^@article\{Sample_2025, title=\{Local buckling[^\n]+\n\n@article\{Sample_2025a, title=\{Another[^\n]+\n\n@book\{Odd_1999, [^\n]+\n$/); assert.deepEqual(r.failed.map((f) => f.doi), ['10.5555/nowhere', '10.5555/page', 'hello']); assert.deepEqual(r.failed.map((f) => f.error), ['doi.org doesn’t know this one.', 'doi.org has no BibTeX entry for this one.', 'That isn’t a DOI.']);
  assert.ok(DOIS.every((d) => d.headers.accept === 'application/x-bibtex' && !d.headers.authorization && !d.headers.cookie)); const asked = DOIS.length;
  assert.equal((await a.post('sources/bib', { dois: ['10.5555/12345678'] })).failed.length, 0); assert.equal(DOIS.length, asked, 'kept'); const c = (await a.get('chats?limit=200')).chats.find((x) => x.title === 'Compare beam cross-sections'); assert.equal((await of(c.id)).papers[0].title, 'Local buckling of thin-walled square tubes in bending');
  BIBS['10.5555/slow'] = '@misc{s}'; DELAY.ms = 1000 * SLOW; try { assert.match((await a.post('sources/bib', { dois: ['10.5555/slow'] })).failed[0].error, /took too long/); } finally { DELAY.ms = 0; } DELAY.off = true; try { const off = await a.post('sources/bib', { dois: ['10.5555/slow', '10.5555/two'] }); assert.match(off.failed[0].error, /can’t be reached/); assert.match(off.bib, /Another/); } finally { DELAY.off = false; }
  await assert.rejects(a.post('sources/bib', { dois: [] }), /at least one paper/); await assert.rejects(a.post('sources/bib', {}), /at least one paper/); await assert.rejects(a.post('sources/bib', { dois: Array.from({ length: 51 }, (_, i) => `10.5555/${i}`) }), /up to 50 papers/);
});
