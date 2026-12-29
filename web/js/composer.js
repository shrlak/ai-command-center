import { useEffect, useLayoutEffect, useRef, useState } from '/lib/preact.js';
import { NAME } from './data.js';
import { Tray, useDrop, useFiles } from './files.js';
import { findSkills } from './skills.js';
import { Avatar, Icon, calm, html, spring } from './ui.js';

// Where the text was when you pressed send, so the bubble can fly up from there.
let from = null;
export const takeOff = () => { const f = from; from = null; return f; };
export function fly(el) {
  const f = takeOff();
  if (!f || !el || calm()) return;
  const r = el.getBoundingClientRect();
  el.animate([{ transform: `translate(${f.left - r.left}px, ${f.top - r.top}px) scale(${Math.min(1.6, Math.max(0.7, f.width / r.width))}, 1)`, borderRadius: '18px' }, { transform: 'none' }], { duration: 560, easing: spring('soft') });
}

export function Composer({ placeholder, onSend, onStop, running, ais = [], autofocus, label = 'Message', draft, stopLabel = 'Stop the group', hold, tools, skills = [], files: takes }) {
  // hold: why you can't send right now. Your text stays in the box. tools: what stands next to the send button. skills: what “/” offers. files: whether you can add some.
  // Drafts are kept on the disk, so they also survive an update.
  const kept = draft && `draft-${draft}`, [text, setText] = useState(() => (kept && localStorage[kept]) || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null), f = useFiles(takes && draft && `files-${draft}`), pick = useRef();
  const [at, setAt] = useState(null); // open menu: a name after “@”, or a skill after “/”
  const area = useRef(), add = (list) => { f.add(list); setError(null); area.current.focus(); }, over = useDrop(area, takes ? add : null);
  useEffect(() => { if (kept) { if (text) localStorage[kept] = text; else delete localStorage[kept]; } }, [text]);
  useLayoutEffect(() => { const a = area.current; a.style.height = '0'; a.style.height = `${Math.min(200, a.scrollHeight)}px`; }, [text]);
  useEffect(() => { if (!hold) setError(null); }, [hold]);
  useEffect(() => { if (autofocus) area.current.focus(); }, []);
  const matches = !at ? [] : at.sign === '/' ? findSkills(skills, at.word).map((s) => ({ key: s.name, name: s.name, about: s.about, ais: s.ais })) : ais.filter((a) => NAME[a].toLowerCase().startsWith(at.word.toLowerCase())).map((a) => ({ key: a, name: NAME[a], ais: [a] }));
  const type = (e) => {
    const v = e.target.value, pos = e.target.selectionStart;
    setText(v); setError(null);
    const m = v.slice(0, pos).match(/(?:^|\s)([@/])([\w:.-]*)$/);
    setAt(m && (m[1] === '/' ? skills.length > 0 : ais.length > 1) ? { sign: m[1], word: m[2], start: pos - m[2].length - 1, pick: 0 } : null);
  };
  const mention = (m) => { const v = `${text.slice(0, at.start)}${at.sign}${m.name} ${text.slice(at.start + at.word.length + 1)}`; setText(v); setAt(null); area.current.focus(); };
  const menu = useRef();
  useEffect(() => { menu.current?.children[at?.pick]?.scrollIntoView({ block: 'nearest' }); }, [at?.pick]);
  const send = async () => {
    const t = text.trim();
    if (!t && !f.files.length) { area.current.focus(); return; }
    if (busy) return;
    if (hold) { setError(hold); return; }
    if (f.busy) { setError('The files are still being added. Send again in a moment.'); return; }
    if (f.files.some((x) => x.error)) { setError('Remove the file that couldn’t be added first.'); return; }
    const with_ = f.take();
    from = area.current.getBoundingClientRect();
    setBusy(true); setText('');
    try { await onSend(t, with_.map((x) => x.path)); } catch (e) { f.back(with_); setText((now) => (now.trim() ? `${t}\n${now}` : t)); setError(e.message); takeOff(); }
    setBusy(false);
    // Sending can take a while on a busy computer. If you're already writing somewhere else by then, the cursor stays there.
    const on = document.activeElement;
    if (!on || on === document.body || on.closest('.composer') === area.current?.closest('.composer')) area.current?.focus();
  };
  const key = (e) => {
    if (e.keyCode === 229) return; // This Enter only finishes a word in an input method. Safari doesn't say isComposing for it.
    if (matches.length) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setAt({ ...at, pick: (at.pick + (e.key === 'ArrowDown' ? 1 : -1) + matches.length) % matches.length }); return; }
      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); mention(matches[at.pick] || matches[0]); return; }
      if (e.key === 'Escape') { e.stopPropagation(); setAt(null); return; }
    }
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); }
  };
  const ready = !!text.trim() || f.files.length > 0;
  return html`<div class="composer" data-over=${over}>${over && html`<p class="drop-here" role="status">Drop to attach</p>`}
    ${error && html`<p class="error-text" role="alert">${error}</p>`}
    ${matches.length > 0 && html`<ul class="mentions" data-skills=${at.sign === '/'} ref=${menu} role="listbox" id="mentions" aria-label=${at.sign === '/' ? 'Use a skill' : 'Ask only one AI'}>${matches.map((m, i) => html`<li key=${m.key} id=${`mention-${i}`} role="option" aria-selected=${i === at.pick} onPointerDown=${(e) => { e.preventDefault(); mention(m); }}><span class="mention-ais">${m.ais.map((a) => html`<${Avatar} key=${a} ai=${a} size=${24} />`)}</span>${at.sign === '/' ? html`<span class="mention-text"><b>${m.name}</b>${m.about && html`<small>${m.about}</small>`}${m.ais.length > 0 && html`<span class="sr">, ${m.ais.map((a) => NAME[a]).join(', ')}</span>`}</span>` : html`${m.name}<small>answers alone</small>`}</li>`)}</ul>`}
    <${Tray} files=${f.files} onRemove=${f.remove} />
    <div class="composer-field" data-files=${!!takes}>${takes && html`<button type="button" class="icon-button clip" aria-label="Add files" title="Add files" onClick=${() => pick.current.click()}><${Icon} name="clip" size=${20} /></button><input ref=${pick} type="file" multiple hidden onChange=${(e) => { add(e.target.files); e.target.value = ''; }} />`}<textarea ref=${area} rows="1" value=${text} placeholder=${placeholder} aria-label=${label} aria-controls=${matches.length ? 'mentions' : null} aria-activedescendant=${matches.length ? `mention-${Math.min(at.pick, matches.length - 1)}` : null} onInput=${type} onKeyDown=${key} onPaste=${(e) => { const list = e.clipboardData?.files; if (takes && list?.length) { e.preventDefault(); add(list); } }} onBlur=${() => setAt(null)} />${tools}
      ${running && (hold || !ready) ? html`<button type="button" class="send stop" aria-label=${stopLabel} title=${stopLabel} onClick=${onStop}><${Icon} name="stop" size=${18} fill="currentColor" /></button>`
        : html`<button type="button" class="send" aria-label="Send" data-ready=${ready} onClick=${send}><${Icon} name="up" size=${18} stroke-width="2.4" /></button>`}</div></div>`;
}
