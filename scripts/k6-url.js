const absoluteUrl = /^(https?):\/\/([a-z0-9.-]+(?::\d+)?)(\/[^?#]*)?(\?[^#]*)?(#.*)?$/i;

export function parseHttpUrl(value) {
  const match = String(value || '').match(absoluteUrl);
  if (!match) throw new Error('Only absolute HTTP(S) URLs are supported by the load scripts.');
  const protocol = `${match[1].toLowerCase()}:`;
  const host = match[2].toLowerCase();
  const pathname = match[3] || '/';
  const search = match[4] || '';
  const hash = match[5] || '';
  return { protocol, host, hostname: host.replace(/:\d+$/, ''), origin: `${protocol}//${host}`, pathname, search, hash, href: `${protocol}//${host}${pathname}${search}${hash}` };
}

export function resolveHttpUrl(reference, base) {
  const value = String(reference || '');
  if (/^https?:\/\//i.test(value)) return parseHttpUrl(value).href;
  const parsedBase = parseHttpUrl(base);
  if (value.startsWith('//')) return `${parsedBase.protocol}${value}`;
  if (value.startsWith('/')) return `${parsedBase.origin}${value}`;
  const directory = parsedBase.pathname.slice(0, parsedBase.pathname.lastIndexOf('/') + 1);
  return `${parsedBase.origin}${directory}${value}`;
}
