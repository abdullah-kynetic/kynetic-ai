// Small string-based HTML reading for the site collector (no HTML library in the portal). Works on saved
// HTML so it can be tested on fixtures.

const decode = (s: string) =>
  s
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&copy;/g, '©');

export function attrs(tag: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of tag.matchAll(
    /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*("([^"]*)"|'([^']*)'|([^\s"'>]+))/g
  ))
    out[m[1].toLowerCase()] = decode(m[3] ?? m[4] ?? m[5] ?? '');
  return out;
}

export const stripTags = (s: string) =>
  decode(
    s
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
  )
    .replace(/\s+/g, ' ')
    .trim();

export type Anchor = { href: string; text: string };
export type FormInput = { tag: string; type: string; name: string; placeholder: string };
export type RawForm = {
  action: string;
  method: string;
  id: string;
  cls: string;
  role: string;
  text: string;
  inputs: FormInput[];
};
export type Script = { src: string; text: string; ld: boolean };

export type ParsedHtml = {
  title: string;
  anchors: Anchor[];
  buttons: string[];
  forms: RawForm[];
  scripts: Script[];
  iframes: string[];
  metas: Record<string, string>[];
  text: string;
};

export function parseHtml(html: string): ParsedHtml {
  const src = html ?? '';
  const scripts: Script[] = [];
  for (const m of src.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    const a = attrs(`<script ${m[1]}>`);
    scripts.push({
      src: a.src ?? '',
      text: m[2].slice(0, 20000),
      ld: (a.type ?? '').toLowerCase() === 'application/ld+json'
    });
  }
  for (const m of src.matchAll(/<script\b([^>]*)\/>/gi))
    scripts.push({ src: attrs(`<script ${m[1]}>`).src ?? '', text: '', ld: false });
  const body = src
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ');
  const anchors: Anchor[] = [...body.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)].map((m) => ({
    href: attrs(`<a ${m[1]}>`).href ?? '',
    text: stripTags(m[2])
  }));
  const buttons = [...body.matchAll(/<button\b[^>]*>([\s\S]*?)<\/button>/gi)].map((m) =>
    stripTags(m[1])
  );
  const forms: RawForm[] = [...body.matchAll(/<form\b([^>]*)>([\s\S]*?)<\/form>/gi)].map((m) => {
    const a = attrs(`<form ${m[1]}>`);
    const inputs: FormInput[] = [...m[2].matchAll(/<(input|textarea|select)\b([^>]*)>/gi)].map(
      (i) => {
        const ia = attrs(`<${i[1]} ${i[2]}>`);
        const tag = i[1].toLowerCase();
        return {
          tag,
          type: (ia.type ?? (tag === 'input' ? 'text' : tag)).toLowerCase(),
          name: (ia.name ?? '').toLowerCase(),
          placeholder: ia.placeholder ?? ''
        };
      }
    );
    return {
      action: a.action ?? '',
      method: (a.method ?? 'get').toLowerCase(),
      id: a.id ?? '',
      cls: a.class ?? '',
      role: a.role ?? '',
      text: stripTags(m[2]),
      inputs
    };
  });
  return {
    title: stripTags(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(src)?.[1] ?? '').slice(0, 160),
    anchors,
    buttons,
    forms,
    scripts,
    iframes: [...body.matchAll(/<iframe\b([^>]*)>/gi)].map((m) => {
      const a = attrs(`<iframe ${m[1]}>`);
      return a.src ?? a['data-src'] ?? '';
    }),
    metas: [...src.matchAll(/<meta\b[^>]*>/gi)].map((m) => attrs(m[0])),
    text: stripTags(body)
  };
}

export function resolveUrl(href: string, base: string): string | null {
  try {
    return new URL(href, base).toString();
  } catch {
    return null;
  }
}
