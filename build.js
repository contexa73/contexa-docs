/**
 * Builds docs.ctxa.ai: one static site per language.
 *
 * Input:  site.json (contents and order of the documents), templates/page.html, locale/ (interface texts),
 *         content/{en,ko}/ (the documents), assets/
 * Output: dist/en, dist/ko, dist/assets, 404.html, sitemap.xml, robots.txt, llms.txt
 *
 * A document holds its own text only. The build adds what follows from the whole site: the contents on the left, the
 * headings on the right, the previous and next documents, the frame of code samples and the labels of table cells.
 *
 * Usage: node build.js
 */

const fs = require('fs');
const path = require('path');
const cheerio = require('cheerio');
const Prism = require('prismjs');
require('prismjs/components/')(['java', 'yaml', 'bash', 'json', 'properties', 'powershell', 'groovy', 'kotlin', 'sql', 'http']);

const ROOT = __dirname;
const CONTENT_DIR = path.join(ROOT, 'content');
const ASSETS_DIR = path.join(ROOT, 'assets');
const DIST_DIR = path.join(ROOT, 'dist');

const LANGUAGES = ['en', 'ko'];
const CACHE_BUST = '?v=' + Date.now();
const SITE = JSON.parse(readUtf8(path.join(ROOT, 'site.json')));
// The released version of CONTEXA these documents describe. Every {{contexa.version}} marker is replaced with it.
const CONTEXA_VERSION = SITE.version;
const DOCS_BASE_URL = 'https://docs.ctxa.ai';
const SITE_BASE_URL = 'https://ctxa.ai';
const DEMO_BASE_URL = 'https://demo.ctxa.ai';
const GITHUB_ORGANIZATION_URL = 'https://github.com/contexa-security';
const SOURCE_REPOSITORY_URL = 'https://github.com/contexa-security/contexa';
const MAVEN_CENTRAL_URL = 'https://central.sonatype.com/artifact/ai.ctxa/spring-boot-starter-contexa';
// The key search engines of the IndexNow protocol read at /indexnow-key.txt to accept the addresses submitted after a
// deployment. It is public by design: it proves only that the submitter can publish on this host.
const INDEXNOW_KEY = '3f10a6a874e4efdce78f199df9701b0d';

const ALL_SETTINGS = 'docs/install/configuration/index-all';
const LANGUAGE_NAMES = {
  java: 'Java', yaml: 'YAML', bash: 'Bash', json: 'JSON', properties: 'Properties', powershell: 'PowerShell',
  groovy: 'Gradle (Groovy)', kotlin: 'Gradle (Kotlin)', xml: 'XML', html: 'HTML', sql: 'SQL', http: 'HTTP',
  javascript: 'JavaScript', text: ''
};

// -- Utilities ------------------------------------------------------------------------------------------------------

function readUtf8(filePath) {
  return fs.readFileSync(filePath, 'utf-8').replace(/^\uFEFF/, '');
}

function writeFile(filePath, text) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, text, 'utf-8');
}

function copyDirSync(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const item of fs.readdirSync(src, { withFileTypes: true })) {
    const from = path.join(src, item.name), to = path.join(dest, item.name);
    if (item.isDirectory()) copyDirSync(from, to);
    else fs.copyFileSync(from, to);
  }
}

const escapeHtml = (text) => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const oneLine = (text) => text.replace(/\s+/g, ' ').trim();
const shorten = (text, length) => (text.length > length ? text.slice(0, length - 1).trimEnd() + '…' : text);
const parse = (html) => cheerio.load(html, { xml: { xmlMode: false, decodeEntities: false, recognizeSelfClosing: true } }, false);
// The text of an element as a reader sees it, with its entities decoded.
const plain = (html) => oneLine(cheerio.load('<i>' + html + '</i>')('i').text());

// The address a document is served at, after the language: 'index' gives '', 'docs/install/index' gives '/docs/install'.
function servedPath(pagePath) {
  const p = '/' + pagePath.replace(/\\/g, '/').replace(/^\/+/, '').replace(/\.html$/, '');
  if (p === '/index') return '';
  return p.endsWith('/index') ? p.slice(0, -'/index'.length) : p;
}

// A link as it is served, from the document that holds it. External links, anchors and assets stay as they are.
function servedLink(href, pagePath, lang) {
  if (!href || /^(#|\/\/|[a-z]+:)/i.test(href)) return href;
  const cut = href.search(/[?#]/);
  const target = cut >= 0 ? href.slice(0, cut) : href, suffix = cut >= 0 ? href.slice(cut) : '';
  const absolute = target.startsWith('/')
    ? (/^\/(en|ko|assets)(\/|$)/.test(target) ? target : '/' + lang + target)
    : path.posix.join('/', lang, path.posix.dirname(pagePath), target);
  if (absolute.startsWith('/assets/')) return absolute + suffix;
  const language = absolute.slice(1, 3);
  return '/' + language + servedPath(absolute.slice(4) || 'index') + suffix;
}

// -- The site: groups and documents ---------------------------------------------------------------------------------

const GROUPED = SITE.groups.flatMap((group) => group.pages.map((page) => ({ ...page, group })));
const PAGES = [...GROUPED, ...SITE.other];

function sidebar(lang, current) {
  const group = GROUPED.find((page) => page.path === current)?.group || (current === 'index' ? SITE.groups[0] : null);
  return SITE.groups.map((g) =>
    `<details${g === group ? ' open' : ''}><summary>${g[lang]}</summary><ul>` +
    g.pages.map((page) => `<li><a href="/${lang}${servedPath(page.path)}"${page.path === current ? ' aria-current="page"' : ''}>${page[lang]}</a></li>`).join('') +
    '</ul></details>').join('\n');
}

function neighbours(lang, current, texts) {
  const at = GROUPED.findIndex((page) => page.path === current);
  if (at < 0) return '';
  const link = (page, label, rel) => (page
    ? `<a href="/${lang}${servedPath(page.path)}" rel="${rel}"><small>${label}</small>${page[lang]}</a>` : '<span></span>');
  return `<nav class="next" aria-label="${texts.neighbours}">` +
    link(GROUPED[at - 1], texts.previous, 'prev') + link(GROUPED[at + 1], texts.next, 'next') + '</nav>';
}

// -- A document -----------------------------------------------------------------------------------------------------

function highlight(code, language) {
  const grammar = Prism.languages[{ html: 'markup', xml: 'markup' }[language] || language];
  if (!grammar || code.includes('<')) return code;
  return Prism.highlight(cheerio.load('<i>' + code + '</i>')('i').text(), grammar, language);
}

// The frame of a code sample: what it is, and a button that copies it. Samples in <div class="tabs"> share one frame.
function frameCode($, texts) {
  const label = (pre) => $(pre).attr('data-title') ?? '';
  const copy = `<button type="button" data-copy>${texts.copy}</button>`;
  $('pre > code').each((i, code) => {
    const language = /language-([a-z]+)/.exec($(code).attr('class') || '')?.[1];
    if (language) $(code).html(highlight($(code).html(), language));
    $(code).removeAttr('class');
    const pre = $(code).parent().attr('tabindex', '0');
    if (!pre.attr('data-title') && LANGUAGE_NAMES[language]) pre.attr('data-title', LANGUAGE_NAMES[language]);
  });
  $('div.tabs').each((i, tabs) => {
    const samples = $(tabs).children('pre').get();
    const buttons = samples.map((pre, n) => {
      const button = `<button type="button" role="tab" aria-selected="${n === 0}">${label(pre)}</button>`;
      $(pre).removeAttr('data-title');
      if (n > 0) $(pre).attr('hidden', '');
      return button;
    });
    $(tabs).attr('class', 'code').prepend(`<header><div role="tablist">${buttons.join('')}</div>${copy}</header>`);
  });
  $('pre').each((i, pre) => {
    if ($(pre).parent().hasClass('code')) return;
    const title = label(pre);
    $(pre).removeAttr('data-title').wrap('<div class="code"></div>');
    $(pre).before(`<header>${title || ''}${title ? '' : '<span></span>'}${copy}</header>`);
  });
}

// A long name in a narrow column breaks after a separator or at a capital letter, never in the middle of a word.
const BREAK_AFTER = /([._/\-:?=&](?=[\p{L}\p{N}{<]))/gu;
const LONG_WORD = /[A-Za-z]{21,}/g;
const NARROW_WORD = /[A-Za-z]{12,}/g;            // the boxes of a row of steps are narrower than a table cell

function breakLongNames($) {
  $('td code, th code, .dia code, .steps code, .gate code').each((i, code) => {
    const narrow = $(code).closest('.flow.row, .outcomes, .gate').length > 0;
    if ($(code).children().length || $(code).text().length < (narrow ? 12 : 15)) return;
    const html = $(code).html().split(/(&[a-z#0-9]+;)/).map((part, n) => n % 2 ? part : part
      .replace(BREAK_AFTER, '$1<wbr>')
      .replace(narrow ? NARROW_WORD : LONG_WORD, (word) => word.replace(/([a-z])([A-Z])/g, '$1<wbr>$2'))).join('');
    $(code).html(html);
  });
}

// Tables scroll inside their own frame, and each cell carries the heading of its column, which a phone shows beside it.
// A table of settings is drawn as a list: the name and the default on one line, the meaning below.
function frameTables($, lang) {
  $('table').each((i, table) => {
    const heads = $(table).find('thead th').map((n, th) => oneLine($(th).text())).get();
    const isSettings = heads.length >= 3 && /^(설정|Setting)/.test(heads[0]) && /^(기본값|Default)/.test(heads[1]);
    $(table).find('tbody tr').each((n, row) => {
      let column = 0;
      $(row).children('td').each((c, cell) => {
        if (heads[column]) $(cell).attr('data-l', escapeHtml(heads[column]));
        column += Number($(cell).attr('colspan') || 1);
      });
    });
    if (isSettings) $(table).addClass('keys');
    $(table).wrap('<div class="scroll"></div>');
  });
}

function headings($) {
  const used = new Set($('[id]').map((i, e) => $(e).attr('id')).get());
  return $('h2').map((i, h2) => {
    if (!$(h2).attr('id')) {
      let id = 'section-' + (i + 1);
      while (used.has(id)) id += '-1';
      $(h2).attr('id', id);
    }
    return { id: $(h2).attr('id'), html: $(h2).html().replace(/<\/?a\b[^>]*>/g, '') };
  }).get();
}

// What a page is, stated for search engines. Only values the build knows are stated; no dates or authors are made up.
function structuredData(lang, pagePath, url, title, description) {
  const organization = {
    '@type': 'Organization', '@id': SITE_BASE_URL + '/#organization', name: 'CONTEXA', url: SITE_BASE_URL,
    logo: DOCS_BASE_URL + '/assets/img/contexa.png', sameAs: [GITHUB_ORGANIZATION_URL]
  };
  const software = {
    '@type': 'SoftwareSourceCode', '@id': SITE_BASE_URL + '/#software', name: 'Contexa',
    description: 'Open-source post-authentication runtime security for Spring Boot.', url: SITE_BASE_URL,
    codeRepository: SOURCE_REPOSITORY_URL, programmingLanguage: 'Java', runtimePlatform: 'Spring Boot',
    license: 'https://www.apache.org/licenses/LICENSE-2.0', version: CONTEXA_VERSION
  };
  const website = {
    '@type': 'WebSite', '@id': DOCS_BASE_URL + '/' + lang + '#website', name: 'CONTEXA Docs',
    url: DOCS_BASE_URL + '/' + lang, inLanguage: lang, publisher: { '@id': organization['@id'] }
  };
  const article = pagePath.startsWith('docs/') || pagePath === 'get-started';
  const page = {
    '@type': article ? 'TechArticle' : 'WebPage', '@id': url + '#page', url, [article ? 'headline' : 'name']: title,
    description, inLanguage: lang, isPartOf: { '@id': website['@id'] }, about: { '@id': software['@id'] },
    publisher: { '@id': organization['@id'] }
  };
  const json = JSON.stringify({ '@context': 'https://schema.org', '@graph': [organization, software, website, page] });
  return '<script type="application/ld+json">' + json.replace(/</g, '\\u003c') + '</script>';
}

function headTags(lang, pagePath, title, description) {
  const url = `${DOCS_BASE_URL}/${lang}${servedPath(pagePath)}`;
  if (pagePath === '404') return '<meta name="robots" content="noindex">';
  return [
    `<link rel="canonical" href="${url}">`,
    `<link rel="alternate" hreflang="x-default" href="${DOCS_BASE_URL}/en${servedPath(pagePath)}">`,
    ...LANGUAGES.map((l) => `<link rel="alternate" hreflang="${l}" href="${DOCS_BASE_URL}/${l}${servedPath(pagePath)}">`),
    `<meta property="og:type" content="article">`,
    `<meta property="og:site_name" content="CONTEXA Docs">`,
    `<meta property="og:title" content="${escapeHtml(title)}">`,
    `<meta property="og:description" content="${escapeHtml(description)}">`,
    `<meta property="og:url" content="${url}">`,
    `<meta property="og:image" content="${DOCS_BASE_URL}/assets/img/contexa.png">`,
    `<meta name="twitter:card" content="summary">`,
    pagePath === 'index' ? '<meta name="google-site-verification" content="GDv0cwaKmqP7-7X26N4uB5a47P9DuOg7jXbEFh4X1_4">' : '',
    structuredData(lang, pagePath, url, title, description)
  ].filter(Boolean).join('\n');
}

const fill = (template, values) => template.replace(/\{\{([\w.]+)\}\}/g, (marker, key) => {
  if (values[key] === undefined) throw new Error('no value for ' + marker);
  return values[key];
});

function buildPage(page, lang, texts, template, settings) {
  const file = [lang, 'en'].map((l) => path.join(CONTENT_DIR, l, page.path + '.html')).find((f) => fs.existsSync(f));
  if (!file) throw new Error('no content for ' + page.path);
  const $ = parse(readUtf8(file).split('{{contexa.version}}').join(CONTEXA_VERSION));
  $('[href]').each((i, e) => { $(e).attr('href', servedLink($(e).attr('href'), page.path, lang)); });
  $('[src]').each((i, e) => { $(e).attr('src', servedLink($(e).attr('src'), page.path, lang)); });
  if (page.path === ALL_SETTINGS) fillSettings($, settings, lang);

  const h1 = plain($('h1').first().html() || page[lang]);
  const lead = shorten(plain($('.lead').first().html() || ''), 200);
  const title = page.path === 'index' ? texts.homeTitle : `${h1} | CONTEXA Docs`;
  const toc = headings($);
  const sections = searchSections($);
  frameTables($, lang);
  breakLongNames($);
  frameCode($, texts);

  const other = lang === 'en' ? 'ko' : 'en';
  const html = fill(template, {
    ...Object.fromEntries(Object.entries(texts).map(([key, value]) => ['t.' + key, value])),
    lang, title: escapeHtml(title), description: escapeHtml(lead), v: CACHE_BUST,
    head: headTags(lang, page.path, h1, lead),
    layout: page.path === ALL_SETTINGS ? ' wide' : '',
    version: CONTEXA_VERSION,
    source: SOURCE_REPOSITORY_URL,
    other, otherHref: `/${other}${servedPath(page.path)}`,
    sidebar: sidebar(lang, page.path),
    crumb: page.group ? `<p class="crumb">${page.group[lang]}</p>` : '',
    content: $.root().html().trim(),
    module: page.modules ? `<span>${texts.module}: ${page.modules.map((m) => `<code>${m}</code>`).join(' ')}</span>` : '',
    neighbours: neighbours(lang, page.path, texts),
    toc: toc.length > 1 ? `<b>${texts.toc}</b>` + toc.map((h) => `<a href="#${h.id}">${h.html}</a>`).join('') : ''
  });
  writeFile(path.join(DIST_DIR, lang, page.path + '.html'), html);
  return { path: page.path, title: h1, name: page[lang], group: page.group?.[lang] || '', description: lead, sections };
}

// -- Search ---------------------------------------------------------------------------------------------------------

// The document cut at its headings: what a search result names and links to.
function searchSections($) {
  const sections = [{ id: '', title: '', text: '' }];
  const visit = (node) => {
    if (node.type === 'text') { sections[sections.length - 1].text += node.data + ' '; return; }
    if (node.type !== 'tag' || node.name === 'svg') return;
    if (/^h[23]$/.test(node.name)) sections.push({ id: $(node).attr('id') || '', title: plain($(node).html()), text: '' });
    else if (node.name !== 'h1') $(node).contents().each((i, child) => visit(child));
  };
  $.root().contents().each((i, node) => visit(node));
  return sections.map((s) => ({ ...s, text: plain(s.text) }));
}

// The table of all settings. Its rows hold the name, the default and the type; a row without a purpose takes it from the
// document that explains the setting, so the explanation is written once.
function readSettings(lang) {
  const purposes = new Map();
  for (const page of GROUPED) {
    const file = path.join(CONTENT_DIR, lang, page.path + '.html');
    if (page.path === ALL_SETTINGS || !fs.existsSync(file)) continue;
    const $ = parse(readUtf8(file));
    $('table').each((i, table) => {
      const heads = $(table).find('thead th').map((n, th) => oneLine($(th).text())).get();
      if (heads.length < 3 || !/^(설정|Setting)/.test(heads[0]) || !/^(기본값|Default)/.test(heads[1])) return;
      $(table).find('tbody tr').each((n, row) => {
        const cells = $(row).children('td');
        const names = cells.eq(0).find('code').map((c, code) => plain($(code).html())).get();
        if (names.length !== 1 || purposes.has(names[0])) return;
        const sentence = firstSentence(plain(cells.eq(2).html() || ''));
        if (sentence) purposes.set(names[0], sentence);
      });
    });
  }
  const $ = parse(readUtf8(path.join(CONTENT_DIR, lang, ALL_SETTINGS + '.html')));
  return $('table.all-settings tbody tr').map((i, row) => {
    const cells = $(row).children('td'), link = cells.eq(4).find('a');
    const name = plain(cells.eq(0).find('code').html());
    return {
      name,
      marks: cells.eq(0).find('em').map((n, em) => $(em).attr('class')).get(),
      default: plain(cells.eq(1).html()), sample: /^\s*<code>/.test(cells.eq(1).html()) ? plain(cells.eq(1).find('code').first().html()) : '',
      type: plain(cells.eq(2).html()),
      use: plain(cells.eq(3).html()) || purposes.get(name) || '',
      page: plain(link.html() || ''), href: link.length ? servedLink(link.attr('href'), ALL_SETTINGS, lang) : ''
    };
  }).get();
}

function firstSentence(text) {
  const end = /[.。](?=\s|$)/.exec(text.replace(/\b(e\.g|i\.e|vs)\./g, (m) => m.replace(/\./g, '·')));
  return shorten(end ? text.slice(0, end.index + 1) : text, 170);
}

function fillSettings($, settings, lang) {
  $('table.all-settings tbody tr').each((i, row) => {
    const cell = $(row).children('td').eq(3);
    if (!cell.html().trim()) cell.html(escapeHtml(settings[i].use));
  });
  const live = settings.filter((s) => !s.marks.includes('off'));
  $('[data-count=all]').text(settings.length);
  $('[data-count=off]').text(settings.length - live.length);
  $('[data-count=since]').text(settings.filter((s) => s.marks.includes('since')).length);
}

// -- Files for the whole site ---------------------------------------------------------------------------------------

function rootIndex() {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>CONTEXA Docs</title>
<meta name="description" content="Documentation of Contexa: open-source post-authentication runtime security for Spring Boot.">
<link rel="canonical" href="${DOCS_BASE_URL}/en">
${LANGUAGES.map((l) => `<link rel="alternate" hreflang="${l}" href="${DOCS_BASE_URL}/${l}">`).join('\n')}
<link rel="alternate" hreflang="x-default" href="${DOCS_BASE_URL}/en">
<meta name="robots" content="noindex, follow">
<script>var l=null;try{l=localStorage.getItem('contexa-lang')}catch(e){}location.replace('/'+(l||((navigator.language||'').indexOf('ko')===0?'ko':'en')))</script>
<noscript><meta http-equiv="refresh" content="0; url=/en"></noscript>
</head>
<body><p><a href="/en">English</a> · <a href="/ko" lang="ko">한국어</a></p></body>
</html>
`;
}

function movedPage(lang, target) {
  const href = `/${lang}${servedPath(target)}`;
  return `<!DOCTYPE html>
<html lang="${lang}"><head><meta charset="utf-8"><title>CONTEXA Docs</title><meta name="robots" content="noindex, follow">
<link rel="canonical" href="${DOCS_BASE_URL}${href}"><meta http-equiv="refresh" content="0; url=${href}"></head>
<body><p><a href="${href}">${DOCS_BASE_URL}${href}</a></p></body></html>
`;
}

function sitemap() {
  const today = new Date().toISOString().split('T')[0];
  const urls = PAGES.filter((page) => page.path !== '404').flatMap((page) => LANGUAGES.map((lang) => {
    const served = servedPath(page.path);
    return `  <url>
    <loc>${DOCS_BASE_URL}/${lang}${served}</loc>
${[...LANGUAGES, 'x-default'].map((l) => `    <xhtml:link rel="alternate" hreflang="${l}" href="${DOCS_BASE_URL}/${l === 'x-default' ? 'en' : l}${served}"/>`).join('\n')}
    <lastmod>${today}</lastmod>
  </url>`;
  }));
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
${urls.join('\n')}
</urlset>
`;
}

// What the documentation covers and where each document is, for coding assistants.
function llms(built) {
  const entry = (page) => `- [${page.title}](${DOCS_BASE_URL}/en${servedPath(page.path)}): ${page.description}`;
  const of = (paths) => built.filter((page) => paths.includes(page.path)).map(entry);
  return [
    '# CONTEXA Docs', '',
    `> Documentation of Contexa ${CONTEXA_VERSION}: open-source post-authentication runtime security for Spring Boot. ` +
      'Account takeover and insider misuse pass login and permission checks; Contexa assesses each protected request of ' +
      'a signed-in user or AI agent against the behavioral baseline and business context, then allows, steps up, holds or blocks it. ' +
      'Apache License 2.0, published on Maven Central (group ai.ctxa).', '',
    ...SITE.groups.flatMap((group) => ['## ' + group.en, '', ...of(group.pages.map((page) => page.path)), '']),
    '## Community', '', ...of(['community']), '',
    '## Elsewhere', '',
    `- [Product site](${SITE_BASE_URL}): what Contexa is, how it works and the published evidence`,
    `- [Live demonstration](${DEMO_BASE_URL}): run an attack and see how five security controls answer it`,
    `- [Source code](${SOURCE_REPOSITORY_URL})`,
    `- [Maven Central](${MAVEN_CENTRAL_URL})`, '',
    '## Notes', '', '- Every page is also available in Korean: replace /en/ with /ko/ in its address.', ''
  ].join('\n');
}

// What is answered at an address without a document. The host sends the 404.html at the root, with status 404, for every
// such address in either language; a Korean one goes on to the Korean page.
function notFound() {
  const korean = `<script>if (location.pathname.startsWith('/ko/')) location.replace('/ko/404');</script>`;
  return readUtf8(path.join(DIST_DIR, 'en', '404.html')).replace('</head>', () => korean + '\n</head>');
}

// -- Build ----------------------------------------------------------------------------------------------------------

function build() {
  fs.rmSync(DIST_DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  copyDirSync(ASSETS_DIR, path.join(DIST_DIR, 'assets'));
  const template = readUtf8(path.join(ROOT, 'templates', 'page.html'));

  for (const lang of LANGUAGES) {
    const texts = JSON.parse(readUtf8(path.join(ROOT, 'locale', lang + '.json')));
    const settings = readSettings(lang);
    const built = PAGES.map((page) => {
      try {
        return buildPage(page, lang, texts, template, settings);
      } catch (error) {
        error.message = `${lang}/${page.path}: ${error.message}`;
        throw error;
      }
    });
    for (const [from, to] of Object.entries(SITE.moved)) writeFile(path.join(DIST_DIR, lang, from + '.html'), movedPage(lang, to));

    const pages = built.filter((page) => page.path !== '404').map((page) => ({
      t: page.name, g: page.group, p: `/${lang}${servedPath(page.path)}`,
      s: page.sections.map((s) => [s.id, s.title, s.text.slice(0, 900)])
    }));
    writeFile(path.join(DIST_DIR, 'assets', `search-${lang}.json`), JSON.stringify(pages));
    writeFile(path.join(DIST_DIR, 'assets', `settings-${lang}.json`),
      JSON.stringify(settings.map((s) => [s.name, s.default, s.type, s.marks.join(' '), s.use, s.page, s.href, s.sample])));
    if (lang === 'en') writeFile(path.join(DIST_DIR, 'llms.txt'), llms(built));
    console.log(`${lang}: ${built.length} documents, ${settings.length} settings, ${settings.filter((s) => !s.use && !s.marks.includes('off')).length} of them without a purpose`);
  }

  writeFile(path.join(DIST_DIR, 'index.html'), rootIndex());
  writeFile(path.join(DIST_DIR, '404.html'), notFound());
  writeFile(path.join(DIST_DIR, 'sitemap.xml'), sitemap());
  writeFile(path.join(DIST_DIR, 'robots.txt'), `User-agent: *\nAllow: /\nDisallow: /assets/search-*.json\nDisallow: /assets/settings-*.json\n\nSitemap: ${DOCS_BASE_URL}/sitemap.xml\n`);
  writeFile(path.join(DIST_DIR, 'indexnow-key.txt'), INDEXNOW_KEY);
  // The commit this build was made from, so a deployment can be told apart from the last.
  writeFile(path.join(DIST_DIR, 'build.txt'), (process.env.VERCEL_GIT_COMMIT_SHA || 'local') + '\n');
}

if (require.main === module) build();

module.exports = { servedPath, LANGUAGES, DOCS_BASE_URL };
