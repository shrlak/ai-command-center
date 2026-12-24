// How a chat in ChatGPT's data export reads. Newer exports leave out most of what isn't said to you; older ones hold all of it.
const secs = (n) => (typeof n === 'number' ? Math.round(n * 1000) : null);

/** Edits and retries make a chat a tree. Going up from the current node gives the branch you last saw. */
function branch(c) {
  const map = c.mapping, out = [], seen = new Set();
  let id = c.current_node;
  if (!map[id]) { // without a current node: the newest message that nothing follows
    const followed = new Set(Object.values(map).map((n) => n?.parent));
    id = Object.keys(map).filter((k) => map[k]?.message && !followed.has(k)).sort((a, b) => (map[b].message.create_time || 0) - (map[a].message.create_time || 0))[0];
  }
  for (; id && map[id] && !seen.has(id); id = map[id].parent) { seen.add(id); if (map[id].message) out.push([id, map[id].message]); }
  return out.reverse();
}

const json = (s) => { try { return JSON.parse(s); } catch { return null; } };
const draft = (content, subject) => `${subject ? `**${subject}**\n\n` : ''}${String(content || '').trim()}`;
/** ChatGPT marks sources, places and drafts with signs that only its own page can draw. */
function plain(text, meta) {
  const own = meta?.model_dil_v2?.fallbackMarkdown; // replies with buttons and widgets come with a version in words
  if (typeof own === 'string' && own.trim()) text = own.replace(/<escape>([\s\S]*?)<\/escape>/g, '$1');
  for (const r of meta?.content_references || []) {
    if (!r?.matched_text || !text.includes(r.matched_text) || r.type === 'url' || r.data?.widget_type === 'code_block') continue;
    const words = r.data?.widget_type === 'writing_block' ? draft(r.data.content, r.data.subject) : r.data?.content?.meta?.description || (/^(grouped_)?webpage|^(sources_footnote|nav_list|file|hidden|image)/.test(r.type || '') ? '' : r.alt || '');
    text = text.replaceAll(r.matched_text, () => words);
  }
  const before = text;
  text = text
    .replace(/^:::writing\{([^}\n]*)\}[ \t]*\n([\s\S]*?)\n:::[ \t]*$/gm, (_, about, body) => draft(body, /(?:^|\s)subject="([^"]*)"/.exec(about)?.[1]))
    .replace(/\uE200url\uE202([^\uE200-\uE202]*)\uE202([^\uE200-\uE202]+)\uE201/g, '[$1]($2)')
    .replace(/\uE200entity\uE202([^\uE200\uE201]*)\uE201/g, (_, d) => json(d)?.[1] || '')
    .replace(/\uE200[^\uE200\uE201]*\uE201/g, '').replace(/[\uE200-\uE20F]/g, '')
    .replace(/【(?:cite|\d+[:†][^】]*)】(?:【[^】]*】)?/g, '');
  return (before === text ? text : text.replace(/[ \t]+([.,;:!?)]|$)/gm, '$1').replace(/\n{3,}/g, '\n\n')).trim();
}

/** "gpt-5-6-thinking" is GPT-5.6 Thinking. */
export function modelName(slug) {
  const m = /^gpt-(\d+o?)(?:-(\d{1,2})(?=-|$))?(.*)$/.exec(slug || '');
  if (!m) return slug && slug !== 'auto' ? slug : undefined;
  return [`GPT-${m[1]}${m[2] ? `.${m[2]}` : ''}`, ...m[3].split('-').filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1))].join(' ');
}

const isImage = (p) => p?.content_type === 'image_asset_pointer';
const images = (n) => (n === 1 ? 'an image' : `${n} images`);
/** Your words and ChatGPT's, spoken ones included. Images, canvas documents and files are named. */
export function chatgptMessages(c) {
  const list = branch(c), out = [];
  for (const [i, [mid, m]] of list.entries()) {
    const role = m.author?.role, type = m.content?.content_type, meta = m.metadata || {}, parts = Array.isArray(m.content?.parts) ? m.content.parts : [];
    if (meta.is_visually_hidden_from_conversation) continue;
    const ts = secs(m.create_time), pictures = parts.filter(isImage).length, add = (who, text) => { if (text) out.push({ mid, role: who, text, ts }); };
    if (role === 'tool') { if (type === 'multimodal_text' && pictures && m.author.name !== 'file_search' && meta.command !== 'context_stuff') add('assistant', `Made ${images(pictures)}.`); continue; }
    if (role !== 'user' && role !== 'assistant') continue;
    if (m.recipient && m.recipient !== 'all') { // ChatGPT talks to one of its tools. A new canvas document is worth a line.
      const name = m.recipient === 'canmore.create_textdoc' && json(m.content?.text ?? parts.join(''))?.name;
      if (name) add('assistant', `Made “${String(name).replace(/[_-]+/g, ' ').trim()}”.`);
      continue;
    }
    if (type !== 'text' && type !== 'multimodal_text') continue;
    const next = list[i + 1]?.[1].content?.content_type;
    if (role === 'assistant' && !m.recipient && (next === 'thoughts' || next === 'reasoning_recap')) continue; // a note while it was still thinking
    const said = parts.map((p) => (typeof p === 'string' ? p : p?.content_type === 'audio_transcription' ? p.text : '')).filter(Boolean).join('\n').trim();
    if (role === 'assistant') { add(role, [plain(said, meta), pictures && `Made ${images(pictures)}.`].filter(Boolean).join('\n\n')); continue; }
    const files = [...new Set((meta.attachments || []).map((a) => a?.name).filter(Boolean))];
    add(role, [said, files.length ? `Attached: ${files.join(', ')}` : pictures && `Attached: ${images(pictures)}`].filter(Boolean).join('\n\n'));
  }
  return out;
}

/** The model that answered last. */
export const chatgptModel = (c) => modelName(branch(c).reverse().find(([, m]) => m.author?.role === 'assistant' && m.metadata?.model_slug)?.[1].metadata.model_slug || c.default_model_slug);
