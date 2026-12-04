const allowed = new Set(
  'A B BLOCKQUOTE BR CODE DEL DIV EM H1 H2 H3 H4 H5 H6 HR I LI OL P PRE SPAN STRONG TABLE TBODY TD TH THEAD TR UL'.split(
    ' ',
  ),
);

/**
 * Keeps the formatting of a language server's documentation and drops anything that could
 * run or load: a compromised server must not be able to script the page.
 */
export function sanitizeHTML(html: string) {
  const body = new DOMParser().parseFromString(html, 'text/html').body;
  for (const element of [...body.querySelectorAll('*')]) {
    if (!allowed.has(element.tagName)) {
      element.replaceWith(
        ...(['SCRIPT', 'STYLE'].includes(element.tagName) ? [] : element.childNodes),
      );
      continue;
    }
    for (const { name, value } of [...element.attributes]) {
      const keep =
        name === 'class' || (name === 'href' && element.tagName === 'A' && /^https?:/i.test(value));
      if (!keep) element.removeAttribute(name);
    }
    if (element.tagName === 'A') element.setAttribute('target', '_blank');
  }
  return body.innerHTML;
}
