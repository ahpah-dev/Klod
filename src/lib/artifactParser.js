/**
 * Parses streaming <antArtifact> / <klodArtifact> XML blocks AND promotes substantial
 * standalone HTML / React / SVG / Mermaid / Slides fenced code blocks into versioned Artifacts.
 */

function normalizeType(rawType = '', lang = '') {
  const t = rawType.toLowerCase();
  const l = lang.toLowerCase();
  if (t.includes('react') || l === 'jsx' || l === 'tsx') return 'react';
  if (t.includes('svg') || l === 'svg') return 'svg';
  if (t.includes('mermaid') || l === 'mermaid') return 'mermaid';
  if (t.includes('slides') || l === 'slides') return 'slides';
  if (t.includes('html') || l === 'html') return 'html';
  if (t.includes('markdown') || l === 'markdown' || l === 'md') return 'markdown';
  return 'code';
}

export function parseMessageSegments(text = '') {
  const segments = [];
  // Support both <antArtifact ...> and <klodArtifact ...> (closed or still streaming!)
  const openRe = /<(?:antArtifact|klodArtifact)\s+([^>]*)>/gi;
  let cursor = 0;
  let match;

  while ((match = openRe.exec(text)) !== null) {
    if (match.index > cursor) {
      segments.push({ kind: 'markdown', content: text.slice(cursor, match.index) });
    }
    const attrsStr = match[1] || '';
    const attr = (name) => {
      const m = new RegExp(`${name}=["']([^"']*)["']`, 'i').exec(attrsStr);
      return m ? m[1] : '';
    };
    const bodyStart = match.index + match[0].length;
    const closeMatch = /<\/(?:antArtifact|klodArtifact)>/i.exec(text.slice(bodyStart));
    const isStreaming = !closeMatch;
    const bodyEnd = closeMatch ? bodyStart + closeMatch.index : text.length;
    const rawContent = text.slice(bodyStart, bodyEnd).replace(/^\n/, '');
    const type = normalizeType(attr('type'), attr('language'));
    const identifier = attr('identifier') || `art_${segments.length + 1}`;
    const title = attr('title') || 'Untitled Artifact';
    const language = attr('language') || (type === 'react' ? 'jsx' : type);

    segments.push({
      kind: 'artifact',
      identifier,
      title,
      type,
      language,
      content: rawContent,
      streaming: isStreaming,
    });

    cursor = closeMatch ? bodyEnd + closeMatch[0].length : text.length;
    openRe.lastIndex = cursor;
  }

  if (cursor < text.length) {
    segments.push({ kind: 'markdown', content: text.slice(cursor) });
  }

  // Fallback promotion for substantial fenced HTML/SVG/Mermaid/JSX blocks when model didn't use <antArtifact>
  if (!segments.some((s) => s.kind === 'artifact')) {
    const promoted = [];
    const fenceRe = /```(html|svg|mermaid|jsx|tsx)\s*\n([\s\S]*?)```/gi;
    let last = 0;
    let f;
    let idx = 0;
    while ((f = fenceRe.exec(text)) !== null) {
      const lang = f[1].toLowerCase();
      const body = f[2];
      const substantial =
        lang === 'svg' ||
        lang === 'mermaid' ||
        (lang === 'html' && (body.includes('<html') || body.includes('<canvas') || body.length > 350)) ||
        ((lang === 'jsx' || lang === 'tsx') && body.length > 350);
      if (!substantial) continue;
      if (f.index > last) {
        promoted.push({ kind: 'markdown', content: text.slice(last, f.index) });
      }
      idx += 1;
      const type = normalizeType('', lang);
      promoted.push({
        kind: 'artifact',
        identifier: `auto_${lang}_${idx}`,
        title: `${lang.toUpperCase()} Interactive Preview`,
        type,
        language: lang,
        content: body,
        streaming: false,
      });
      last = f.index + f[0].length;
    }
    if (promoted.length > 0) {
      if (last < text.length) {
        promoted.push({ kind: 'markdown', content: text.slice(last) });
      }
      return promoted;
    }
  }

  return segments;
}

export function collectVersionedArtifacts(threadMessages = []) {
  const byIdentifier = new Map();
  const ordered = [];

  for (const msg of threadMessages) {
    if (msg.role !== 'assistant') continue;
    const segs = parseMessageSegments(msg.content || '');
    for (const seg of segs) {
      if (seg.kind !== 'artifact') continue;
      const prev = byIdentifier.get(seg.identifier) || [];
      const version = prev.length + 1;
      const entry = {
        ...seg,
        id: `${seg.identifier}__v${version}`,
        messageId: msg.id,
        version,
        versions: [...prev, { version, content: seg.content, title: seg.title, messageId: msg.id }],
      };
      // Update version list on all versions for seamless v1/v2 switching
      entry.versions = entry.versions.map((v) => ({ ...v, allVersions: entry.versions }));
      byIdentifier.set(seg.identifier, entry.versions);
      ordered.push(entry);
    }
  }
  return ordered;
}
