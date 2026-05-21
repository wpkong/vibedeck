import { escapeHtml } from './core.js';

export function highlightToolCode(code, lang) {
  if (!window.hljs) return escapeHtml(code);
  try {
    let result;
    if (lang && window.hljs.getLanguage(lang)) {
      result = window.hljs.highlight(code, { language: lang, ignoreIllegals: true });
    } else {
      result = window.hljs.highlightAuto(code);
    }
    return result.value;
  } catch { return escapeHtml(code); }
}

// Custom marked renderer that rewrites absolute http/https links to use the
// VibeDeck proxy path-based scheme (/p/<encoded-url>) so that clicking a link
// in chat opens it through the server-side reverse proxy and ES module
// resolution works correctly inside proxied pages.
function makeProxyRenderer() {
  const renderer = new marked.Renderer();
  const origLink = renderer.link.bind(renderer);
  renderer.link = function (href, title, text) {
    if (href && /^https?:\/\//i.test(href)) {
      const proxyHref = `/p/${encodeURIComponent(href)}`;
      const titleAttr = title ? ` title="${title.replace(/"/g, '&quot;')}"` : '';
      return `<a href="${proxyHref}" target="_blank" rel="noopener"${titleAttr}>${text}</a>`;
    }
    return origLink(href, title, text);
  };
  return renderer;
}

export function renderMarkdown(text) {
  if (!text) return '';
  // Collapse 3+ consecutive newlines to 2 (preserve paragraph breaks, remove excess)
  let clean = text.replace(/\n{3,}/g, '\n\n').trim();
  if (!clean) return '';
  if (typeof marked !== 'undefined' && marked.parse) {
    try {
      const renderer = makeProxyRenderer();
      const raw = marked.parse(clean, { breaks: false, gfm: true, renderer });
      const tmp = document.createElement('div');
      tmp.innerHTML = raw;
      if (window.hljs) {
        tmp.querySelectorAll('pre code').forEach((block) => {
          try {
            const lang = (block.className.match(/language-(\S+)/) || [])[1] || '';
            let result;
            if (lang && window.hljs.getLanguage(lang)) {
              result = window.hljs.highlight(block.textContent, { language: lang, ignoreIllegals: true });
            } else {
              result = window.hljs.highlightAuto(block.textContent);
            }
            block.innerHTML = result.value;
            block.className = 'hljs' + (result.language ? ` language-${result.language}` : '');
          } catch {}
        });
      }
      return tmp.innerHTML.trimEnd();
    } catch { return escapeHtml(text).replace(/\n/g, '<br>'); }
  }
  return escapeHtml(text).replace(/\n/g, '<br>');
}

// Strip injected XML tags from user messages (e.g. <ide_selection>, <turn_meta>).
export function stripIdeTags(text) {
  if (!text || typeof text !== 'string') return text;
  let out = text.replace(/<(?:ide_\w+|turn_meta)[^>]*>[\s\S]*?<\/(?:ide_\w+|turn_meta)>/gi, '');
  out = out.replace(/<(?:ide_\w+|turn_meta)[^>]*\/>/gi, '');
  out = out.replace(/<(?:ide_\w+|turn_meta)[^>]*>/gi, '');
  return out.replace(/\n{3,}/g, '\n\n').trim();
}

// Heuristic: does this string look like a relative file path?
export function looksLikeFilePath(s) {
  if (!s || s.length > 200) return false;
  if (!s.includes('/') && !s.includes('\\') && !/\.[a-z]{1,6}$/i.test(s)) return false;
  if (/^https?:/i.test(s)) return false;
  if (/^(cd|ls|git|npm|node|curl|cat|echo|mkdir|rm|cp|mv|touch|chmod|grep|find)\s/i.test(s)) return false;
  if (s.length < 3) return false;
  return true;
}
