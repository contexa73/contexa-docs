/**
 * Contexa Website i18n Build Script
 *
 * Builds multi-language static site from templates.
 * Input:  src/ (templates), includes/ (shared components), locale/ (translations), content/ (body text)
 * Output: dist/en/, dist/ko/ (complete HTML), dist/assets/ (shared static resources)
 *
 * Usage: node build.js
 */

const fs = require('fs');
const path = require('path');
const cheerio = require('cheerio');

const ROOT = __dirname;
const SRC_DIR = path.join(ROOT, 'src');
const INCLUDES_DIR = path.join(ROOT, 'includes');
const LOCALE_DIR = path.join(ROOT, 'locale');
const CONTENT_DIR = path.join(ROOT, 'content');
const ASSETS_DIR = path.join(ROOT, 'assets');
const DIST_DIR = path.join(ROOT, 'dist');

const LANGUAGES = ['en', 'ko'];
const CACHE_BUST = '?v=' + Date.now();
// The released version of CONTEXA these pages describe. Every {{contexa.version}} marker of the templates,
// includes, locales and content is replaced with it, so a release changes this one line.
const CONTEXA_VERSION = '0.3.0';
const DOCS_BASE_URL = 'https://docs.ctxa.ai';
const SITE_BASE_URL = 'https://ctxa.ai';
const DEMO_BASE_URL = 'https://demo.ctxa.ai';
const GITHUB_ORGANIZATION_URL = 'https://github.com/contexa-security';
const SOURCE_REPOSITORY_URL = 'https://github.com/contexa-security/contexa';
const MAVEN_CENTRAL_URL = 'https://central.sonatype.com/artifact/ai.ctxa/spring-boot-starter-contexa';
// The key search engines of the IndexNow protocol read at /indexnow-key.txt to accept the addresses submitted after a
// deployment (scripts/indexnow.js). It is public by design: it proves only that the submitter can publish on this host.
const INDEXNOW_KEY = '3f10a6a874e4efdce78f199df9701b0d';

// ?? Utilities ??????????????????????????????????????????????

function findHtmlFiles(dir) {
  let results = [];
  for (const item of fs.readdirSync(dir)) {
    const full = path.join(dir, item);
    if (fs.statSync(full).isDirectory()) {
      results = results.concat(findHtmlFiles(full));
    } else if (item.endsWith('.html')) {
      results.push(full);
    }
  }
  return results;
}

function copyDirSync(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const item of fs.readdirSync(src)) {
    const srcPath = path.join(src, item);
    const destPath = path.join(dest, item);
    if (fs.statSync(srcPath).isDirectory()) {
      copyDirSync(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

function cleanDir(dir) {
  if (fs.existsSync(dir)) {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
  fs.mkdirSync(dir, { recursive: true });
}

function readUtf8(filePath) {
  return fs.readFileSync(filePath, 'utf-8').replace(/^\uFEFF/, '');
}

function getRelativeRoot(filePath, langDir) {
  const rel = path.relative(path.dirname(filePath), langDir);
  if (!rel) return './';
  return rel.replace(/\\/g, '/') + '/';
}

// The address a page is served at, after the language: the host serves /en/docs/x and redirects /en/docs/x.html to
// it, so every address the site states about itself (canonical, hreflang, Open Graph, sitemap, search index) names
// the served one. 'index.html' gives '', 'docs/install/index.html' gives '/docs/install'.
function servedPath(pagePath) {
  let p = '/' + pagePath.replace(/\\/g, '/').replace(/^\/+/, '');
  p = p.replace(/\.html$/, '');
  if (p === '/index') return '';
  if (p.endsWith('/index')) p = p.slice(0, -'/index'.length);
  return p;
}

// A root-absolute internal link as the host serves it: /en/docs/x.html becomes /en/docs/x and /en/index.html becomes
// /en. Assets and links that are not pages are left as they are.
function servedLink(absolutePath) {
  if (absolutePath.startsWith('/assets/') || !absolutePath.endsWith('.html')) return absolutePath;
  let p = absolutePath.slice(0, -'.html'.length);
  if (p.endsWith('/index')) p = p.slice(0, -'/index'.length);
  return p || '/';
}

// The text of a title or a description taken from the HTML, with its entities decoded, for places that are not HTML.
function decodeEntities(text) {
  return cheerio.load('<i>' + text + '</i>')('i').text();
}

// What a page is, stated for search engines: the organization, the software the documentation describes, the site in
// this language and the page itself. Only values the build knows are stated; no dates or authors are made up.
function structuredDataTag(lang, pagePath, canonicalUrl, title, description) {
  const organization = {
    '@type': 'Organization',
    '@id': SITE_BASE_URL + '/#organization',
    name: 'CONTEXA',
    url: SITE_BASE_URL,
    logo: DOCS_BASE_URL + '/assets/img/contexa.png',
    sameAs: [GITHUB_ORGANIZATION_URL]
  };
  const software = {
    '@type': 'SoftwareSourceCode',
    '@id': SITE_BASE_URL + '/#software',
    name: 'Contexa',
    description: 'Open-source post-authentication runtime security for Spring Boot.',
    url: SITE_BASE_URL,
    codeRepository: SOURCE_REPOSITORY_URL,
    programmingLanguage: 'Java',
    runtimePlatform: 'Spring Boot',
    license: 'https://www.apache.org/licenses/LICENSE-2.0',
    version: CONTEXA_VERSION
  };
  const website = {
    '@type': 'WebSite',
    '@id': DOCS_BASE_URL + '/' + lang + '#website',
    name: 'CONTEXA Docs',
    url: DOCS_BASE_URL + '/' + lang,
    inLanguage: lang,
    publisher: { '@id': organization['@id'] }
  };
  const isDocsPage = pagePath.replace(/\\/g, '/').startsWith('docs/');
  const plainTitle = decodeEntities(title).replace(/\s*\|\s*CONTEXA Docs$/, '');
  const page = {
    '@type': isDocsPage ? 'TechArticle' : 'WebPage',
    '@id': canonicalUrl + '#page',
    url: canonicalUrl,
    [isDocsPage ? 'headline' : 'name']: plainTitle,
    description: decodeEntities(description),
    inLanguage: lang,
    isPartOf: { '@id': website['@id'] },
    about: { '@id': software['@id'] },
    publisher: { '@id': organization['@id'] }
  };
  const json = JSON.stringify({ '@context': 'https://schema.org', '@graph': [organization, software, website, page] });
  return '<script type="application/ld+json">' + json.replace(/</g, '\\u003c') + '</script>';
}

function absolutizeInternalPath(rawPath, relPath, lang) {
  if (!rawPath) return rawPath;
  const normalized = rawPath.replace(/\\/g, '/');
  if (
    normalized.startsWith('#') ||
    normalized.startsWith('http://') ||
    normalized.startsWith('https://') ||
    normalized.startsWith('//') ||
    normalized.startsWith('mailto:') ||
    normalized.startsWith('tel:') ||
    normalized.startsWith('javascript:') ||
    normalized.startsWith('data:')
  ) {
    return rawPath;
  }

  const suffixIndex = normalized.search(/[?#]/);
  const pathPart = suffixIndex >= 0 ? normalized.slice(0, suffixIndex) : normalized;
  const suffix = suffixIndex >= 0 ? normalized.slice(suffixIndex) : '';

  if (!pathPart) return rawPath;

  if (pathPart.startsWith('/')) {
    const internal = pathPart.slice(1);
    if (internal.startsWith('assets/')) return '/' + internal + suffix;
    if (/^(en|ko)\//.test(internal)) return servedLink('/' + internal) + suffix;
    return servedLink('/' + lang + '/' + internal) + suffix;
  }

  const currentPage = '/' + lang + '/' + relPath.replace(/\\/g, '/');
  const baseDir = path.posix.dirname(currentPage);
  const resolved = path.posix.normalize(path.posix.join(baseDir, pathPart));
  return servedLink(resolved) + suffix;
}

function rewriteInternalAttributesToAbsolute(html, relPath, lang) {
  return html.replace(/(href|src|action)="([^"]*?)"/g, (match, attr, value) => {
    const rewritten = absolutizeInternalPath(value, relPath, lang);
    return attr + '="' + rewritten + '"';
  });
}

function appendInsideFirstElementByClass(html, className, insertion) {
  const classPattern = new RegExp(`<([a-zA-Z][\\w:-]*)\\b[^>]*class="[^"]*\\b${className}\\b[^"]*"[^>]*>`, 'i');
  const openMatch = classPattern.exec(html);
  if (!openMatch) return html;

  const tagName = openMatch[1].toLowerCase();
  const startIndex = openMatch.index;
  const openEndIndex = startIndex + openMatch[0].length;
  const tagPattern = new RegExp(`<\\/?${tagName}\\b[^>]*>`, 'gi');
  tagPattern.lastIndex = startIndex;

  let depth = 0;
  let match;
  while ((match = tagPattern.exec(html)) !== null) {
    const token = match[0];
    const isClosing = token.startsWith('</');
    const isSelfClosing = token.endsWith('/>');

    if (!isClosing) {
      if (!isSelfClosing) depth++;
      continue;
    }

    depth--;
    if (depth === 0 && match.index >= openEndIndex) {
      return html.slice(0, match.index) + insertion + html.slice(match.index);
    }
  }

  return html;
}

function ensureDocsTocSidebar(html, relPath) {
  if (!(relPath.startsWith('docs' + path.sep) || relPath.startsWith('docs/'))) {
    return html;
  }
  if (html.indexOf('id="docs-toc-sidebar"') !== -1) {
    return html;
  }

  return appendInsideFirstElementByClass(
    html,
    'docs-layout',
    '      <aside class="docs-toc-sidebar" id="docs-toc-sidebar" aria-label="On this page navigation"></aside>\n'
  );
}
// ?? i18n Marker Resolution ?????????????????????????????????

function flattenObject(obj, prefix) {
  let result = {};
  for (const [key, value] of Object.entries(obj)) {
    const fullKey = prefix ? prefix + '.' + key : key;
    if (typeof value === 'object' && value !== null) {
      Object.assign(result, flattenObject(value, fullKey));
    } else {
      result[fullKey] = value;
    }
  }
  return result;
}

function resolveI18nMarkers(html, locale, lang, currentRelPath) {
  const flat = flattenObject(locale, '');

  // Replace {{i18n.key}} markers
  html = html.replace(/\{\{i18n\.([a-zA-Z0-9_.]+)\}\}/g, (match, key) => {
    return flat[key] !== undefined ? flat[key] : match;
  });

  // Replace language switcher markers
  const otherLang = lang === 'en' ? 'ko' : 'en';
  const currentPage = '/' + currentRelPath.replace(/\\/g, '/');
  const otherHref = '/' + otherLang + currentPage;
  const selfHref = '/' + lang + currentPage;

  html = html.replace('{{i18n.langSwitch.enHref}}', lang === 'en' ? selfHref : '/en' + currentPage);
  html = html.replace('{{i18n.langSwitch.koHref}}', lang === 'ko' ? selfHref : '/ko' + currentPage);
  html = html.replace('{{i18n.langSwitch.enActive}}', lang === 'en' ? ' active' : '');
  html = html.replace('{{i18n.langSwitch.koActive}}', lang === 'ko' ? ' active' : '');

  return html;
}

// ?? Link Adjustment ????????????????????????????????????????

function adjustLinksToRelative(html, relRoot) {
  // Convert absolute internal links (/path) to relative (relRoot + path)
  return html.replace(/(href|src|action)="\/([^"]*?)"/g, (match, attr, p) => {
    // Skip external protocols and anchors
    if (p.startsWith('http') || p.startsWith('//')) return match;
    return `${attr}="${relRoot}${p}"`;
  });
}

// ?? Main Build Pipeline ????????????????????????????????????

function build() {
  console.log('Contexa i18n Build');
  console.log('==================\n');

  // The English pages with their served address, title and description, for llms.txt.
  const pageCatalog = [];
  // The pages that only send the reader on, as 'en/docs/install/quickstart.html'.
  const movedPages = new Set();

  // Clean dist
  cleanDir(DIST_DIR);

  // Copy assets to dist/assets/
  console.log('Copying assets...');
  copyDirSync(ASSETS_DIR, path.join(DIST_DIR, 'assets'));

  // Load includes
  const header = readUtf8(path.join(INCLUDES_DIR, 'header.html'));
  const footer = readUtf8(path.join(INCLUDES_DIR, 'footer.html'));
  const sidebar = readUtf8(path.join(INCLUDES_DIR, 'docs-sidebar.html'));

  // Find all source templates
  const srcFiles = findHtmlFiles(SRC_DIR);
  console.log(`Found ${srcFiles.length} source templates\n`);

  // Build each language
  for (const lang of LANGUAGES) {
    console.log(`Building ${lang.toUpperCase()}...`);

    const locale = JSON.parse(readUtf8(path.join(LOCALE_DIR, `${lang}.json`)));
    const langDir = path.join(DIST_DIR, lang);
    fs.mkdirSync(langDir, { recursive: true });

    let processed = 0;
    let errors = 0;

    for (const srcFile of srcFiles) {
      const relPath = path.relative(SRC_DIR, srcFile);
      const outFile = path.join(langDir, relPath);

      try {
        let html = readUtf8(srcFile);

        // 1. Inject includes
        html = html.replace('{{header}}', header);
        html = html.replace('{{footer}}', footer);
        html = html.replace('{{sidebar}}', sidebar);

        // 2. Inject content
        // For non-EN languages, load from content/{lang}/ if exists, else fallback to content/en/
        const contentFile = path.join(CONTENT_DIR, lang, relPath);
        const contentFileFallback = path.join(CONTENT_DIR, 'en', relPath);
        // A page whose content opens with a "Redirect" comment only sends the reader on to where its text now lives.
        let movedPage = false;

        if (html.includes('{{content}}')) {
          let contentHtml = '';
          if (fs.existsSync(contentFile)) {
            contentHtml = readUtf8(contentFile);
          } else if (fs.existsSync(contentFileFallback)) {
            contentHtml = readUtf8(contentFileFallback);
          }
          movedPage = /^\s*<!--\s*Redirect\b/.test(contentHtml);
          html = html.replace('{{content}}', contentHtml);
          // A docs page takes its <title> and description from its own heading and lead paragraph, so the
          // browser tab and search results match the page in its language (template titles can go stale).
          const pagePath = relPath.replace(/\\/g, '/');
          if (pagePath === 'index.html') {
            // The home page's title and description are its own headline and lead, in each language.
            const plain = (s) => s.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim().replace(/"/g, '&quot;');
            const h1 = contentHtml.match(/<h1[^>]*>([\s\S]*?)<\/h1>/);
            const lead = contentHtml.match(/<p class="lead[^"]*">([\s\S]*?)<\/p>/);
            if (h1) html = html.replace(/<title>[^<]*<\/title>/, `<title>CONTEXA — ${plain(h1[1])}</title>`);
            if (lead) {
              const desc = plain(lead[1]);
              html = html.replace(/<meta\s+name="description"\s+content="[^"]*">/,
                `<meta name="description" content="${desc.length > 200 ? desc.slice(0, 197) + '…' : desc}">`);
            }
          } else if (pagePath.startsWith('docs/')
              || (lang !== 'en' && ['get-started.html', 'community.html'].includes(pagePath))) {
            // Tags are dropped and entities kept as they are, so the text stays valid in <title> and in an attribute.
            const plain = (s) => s.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim().replace(/"/g, '&quot;');
            const h1 = contentHtml.match(/<h1[^>]*>([\s\S]*?)<\/h1>/);
            const lead = contentHtml.match(/<p class="lead">([\s\S]*?)<\/p>/);
            if (h1) html = html.replace(/<title>[^<]*<\/title>/, `<title>${plain(h1[1])} | CONTEXA Docs</title>`);
            if (lead) {
              const desc = plain(lead[1]);
              html = html.replace(/<meta\s+name="description"\s+content="[^"]*">/,
                `<meta name="description" content="${desc.length > 200 ? desc.slice(0, 197) + '…' : desc}">`);
            }
          }
        }

        // 3. Resolve i18n markers
        html = resolveI18nMarkers(html, locale, lang, relPath);
        html = html.split('{{contexa.version}}').join(CONTEXA_VERSION);

        // 4. Set <html lang="...">
        html = html.replace(/<html\s+lang="[^"]*"/, `<html lang="${lang}"`);

        // 5. Add main-content id for skip link
        html = html.replace('<main class="site-main">', '<main class="site-main" id="main-content">');

        // 6. Add hreflang, favicon, and OG meta tags in <head>
        const pageUrl = servedPath(relPath);
        // hreflang: absolute URLs (as Google recommends)
        const hreflangTags = LANGUAGES.map(l =>
          `<link rel="alternate" hreflang="${l}" href="${DOCS_BASE_URL}/${l}${pageUrl}">`
        ).join('\n  ');
        // x-default hreflang (English is the default)
        const hreflangDefault = `<link rel="alternate" hreflang="x-default" href="${DOCS_BASE_URL}/en${pageUrl}">`;
        // canonical URL
        const canonicalUrl = `${DOCS_BASE_URL}/${lang}${pageUrl}`;

        const titleMatch = html.match(/<title>([^<]*)<\/title>/);
        const pageTitle = titleMatch ? titleMatch[1] : 'CONTEXA';
        const descMatch = html.match(/<meta\s+name="description"\s+content="([^"]*)"/);
        const pageDesc = descMatch ? descMatch[1] : 'Open-source post-authentication runtime security for Spring Boot.';

        // Error pages and moved pages are not pages to find: they are left out of llms.txt, the sitemap and the search
        // index, and a moved page asks search engines not to index it.
        const isErrorPage = relPath.includes('404');
        if (movedPage) {
          movedPages.add(lang + '/' + relPath.replace(/\\/g, '/'));
        }
        if (lang === 'en' && !isErrorPage && !movedPage) {
          pageCatalog.push({
            path: relPath.replace(/\\/g, '/'),
            url: canonicalUrl,
            title: decodeEntities(pageTitle).replace(/\s*\|\s*CONTEXA Docs$/, ''),
            description: decodeEntities(pageDesc)
          });
        }
        const structuredData = movedPage ? ['<meta name="robots" content="noindex, follow">']
          : isErrorPage ? []
          : ['<!-- Structured data -->', structuredDataTag(lang, relPath, canonicalUrl, pageTitle, pageDesc)];

        const headTags = [
          `<!-- Canonical -->`,
          `<link rel="canonical" href="${canonicalUrl}">`,
          `<!-- Favicon -->`,
          `<link rel="icon" type="image/png" sizes="32x32" href="/assets/img/contexa.png">`,
          `<link rel="apple-touch-icon" href="/assets/img/contexa.png">`,
          `<!-- Open Graph -->`,
          `<meta property="og:type" content="website">`,
          `<meta property="og:title" content="${pageTitle}">`,
          `<meta property="og:description" content="${pageDesc}">`,
          `<meta property="og:image" content="${DOCS_BASE_URL}/assets/img/contexa.png">`,
          `<meta property="og:url" content="${canonicalUrl}">`,
          `<meta property="og:site_name" content="CONTEXA">`,
          `<!-- Twitter Card -->`,
          `<meta name="twitter:card" content="summary_large_image">`,
          `<meta name="twitter:title" content="${pageTitle}">`,
          `<meta name="twitter:description" content="${pageDesc}">`,
          `<meta name="twitter:image" content="${DOCS_BASE_URL}/assets/img/contexa.png">`,
          `<!-- Hreflang -->`,
          hreflangDefault,
          ...hreflangTags.split('\n  '),
          ...structuredData
        ].join('\n  ');

        // Early theme initialization to prevent FOUC
        const themeInit = `<script>(function(){var t=localStorage.getItem('contexa-theme');if(t){document.documentElement.setAttribute('data-theme',t)}else if(window.matchMedia&&window.matchMedia('(prefers-color-scheme:dark)').matches){document.documentElement.setAttribute('data-theme','dark')}})()</script>`;

        html = html.replace('</head>', `  ${themeInit}\n  ${headTags}\n</head>`);

        // 7. Rewrite all internal links to root-absolute language-aware paths
        html = rewriteInternalAttributesToAbsolute(html, relPath, lang);

        // 8. Inject theme.js, lang.js, and header-search.js after nav.js
        html = html.replace(
          /(<script\s+[^>]*nav\.js[^>]*><\/script>)/,
          '$1\n  <script src="/assets/js/theme.js"></script>\n  <script src="/assets/js/lang.js"></script>\n  <script src="/assets/js/header-search.js"></script>'
        );

        // 10. Cache busting
        html = html.replace(/(href="[^"]*\.css)(\?v=[^"]*)?(")/g, `$1${CACHE_BUST}$3`);
        html = html.replace(/(src="[^"]*\.js)(\?v=[^"]*)?(")/g, `$1${CACHE_BUST}$3`);

        // 11. Wrap api-tables with scroll container
        html = html.replace(/<div class="table-scroll">(<table[\s\S]*?<\/table>)<\/div>/g, '$1');
        html = html.replace(/<table class="(api-table(?: [^"]*)?)">([\s\S]*?)<\/table>/g,
          '<div class="table-scroll"><table class="$1">$2</table></div>');
        // A prose table names each cell with its column heading, so a phone can show a row as a labelled
        // block instead of squeezing every column (components.css, prose-table under 600px).
        html = html.replace(/<table class="api-table prose-table">([\s\S]*?)<\/table>/g, (table, inner) => {
          const head = inner.match(/<thead>([\s\S]*?)<\/thead>/);
          if (!head) return table;
          const labels = [...head[1].matchAll(/<th[^>]*>([\s\S]*?)<\/th>/g)]
            .map((m) => m[1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim().replace(/"/g, '&quot;'));
          const body = inner.replace(/<tr>([\s\S]*?)<\/tr>/g, (row, cells) => {
            if (!cells.includes('<td')) return row;
            let i = 0;
            return '<tr>' + cells.replace(/<td(?![^>]*data-label)/g, () => `<td data-label="${labels[i++] ?? ''}"`) + '</tr>';
          });
          return `<table class="api-table prose-table">${body}</table>`;
        });

        // 12. Clean up empty comments left by template extraction
        html = html.replace(/\n\s*<!-- Mobile sidebar overlay -->\s*\n/g, '\n');
        html = html.replace(/\n\s*<!-- Mobile sidebar toggle button -->\s*\n/g, '\n');

        // 13. Inject right-side TOC sidebar container for docs pages
        //     Must be inside .docs-layout (flex sibling of .docs-content).
        html = ensureDocsTocSidebar(html, relPath);

        // Write output
        fs.mkdirSync(path.dirname(outFile), { recursive: true });
        fs.writeFileSync(outFile, html, 'utf-8');
        processed++;
      } catch (err) {
        console.error(`  ERROR: ${relPath}: ${err.message}`);
        errors++;
      }
    }

    console.log(`  ${processed} files, ${errors} errors\n`);
  }

  // Create root index.html with language detection redirect
  // SEO: meta information, canonical and noindex so that Googlebot can read the page
  const rootIndex = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>CONTEXA — Detect and respond to threats that get past the login, request by request</title>
  <meta name="description" content="Account takeover and insider misuse pass login and permission checks. CONTEXA assesses each protected request against the behavioral baseline and business context, then allows, steps up or blocks it.">
  <link rel="canonical" href="${DOCS_BASE_URL}/en">
  <link rel="alternate" hreflang="en" href="${DOCS_BASE_URL}/en">
  <link rel="alternate" hreflang="ko" href="${DOCS_BASE_URL}/ko">
  <link rel="alternate" hreflang="x-default" href="${DOCS_BASE_URL}/en">
  <meta name="robots" content="noindex, follow">
  <meta http-equiv="refresh" content="0; url=/en">
  <script>
    var lang = (navigator.language || '').startsWith('ko') ? 'ko' : 'en';
    var stored = localStorage.getItem('contexa-lang');
    if (stored) lang = stored;
    window.location.replace('/' + lang);
  </script>
</head>
<body>
  <h1>CONTEXA — Detect and respond to threats that get past the login, request by request</h1>
  <p>Open-source post-authentication runtime security for Spring Boot.</p>
  <p><a href="/en">View in English</a> | <a href="/ko">한국어로 보기</a></p>
</body>
</html>`;
  fs.writeFileSync(path.join(DIST_DIR, 'index.html'), rootIndex, 'utf-8');

  // Generate search index per language
  console.log('Generating search index...');
  for (const lang of LANGUAGES) {
    const langDir = path.join(DIST_DIR, lang);
    const langFiles = findHtmlFiles(langDir);
    const searchIndex = [];

    for (const file of langFiles) {
      const filePath = path.relative(langDir, file).replace(/\\/g, '/');
      if (filePath.includes('404') || movedPages.has(lang + '/' + filePath)) continue;
      const relPath = '/' + lang + servedPath(filePath);

      const html = fs.readFileSync(file, 'utf-8');
      const $ = cheerio.load(html);

      const title = $('title').text().replace(/\s*[|??]\s*Contexa.*$/i, '').trim() || $('h1').first().text().trim();
      if (!title) continue;

      // Extract headings
      const headings = [];
      $('h2, h3').each(function() { headings.push($(this).text().trim()); });

      // Extract body text (remove scripts, styles, nav, header, footer)
      $('script, style, nav, header, footer, .sidebar, .toc').remove();
      const bodyText = $('main, .content, .doc-content, article, body').text()
        .replace(/\s+/g, ' ').trim().substring(0, 3000);

      if (bodyText.length < 10) continue;

      searchIndex.push({
        t: title,
        p: relPath,
        h: headings.join(' '),
        c: bodyText
      });
    }

    const indexPath = path.join(DIST_DIR, 'assets', `search-index-${lang}.json`);
    fs.writeFileSync(indexPath, JSON.stringify(searchIndex), 'utf-8');
    console.log(`  ${lang}: ${searchIndex.length} pages indexed (${(JSON.stringify(searchIndex).length / 1024).toFixed(1)} KB)`);
  }

  // Generate sitemap.xml
  console.log('Generating sitemap.xml...');
  const now = new Date().toISOString().split('T')[0]; // YYYY-MM-DD
  const distFiles = findHtmlFiles(DIST_DIR);
  const sitemapUrls = [];

  for (const file of distFiles) {
    const relToDistRaw = path.relative(DIST_DIR, file).replace(/\\/g, '/');
    // The root index is noindex, so it is left out; 404 pages are left out too
    if (relToDistRaw === 'index.html') continue;
    if (relToDistRaw.includes('404') || movedPages.has(relToDistRaw)) continue;

    // Only the per-language pages are included
    const langMatch = relToDistRaw.match(/^(en|ko)\//);
    if (!langMatch) continue;

    // The served address of the page, and the same page in each language
    const served = servedPath(relToDistRaw.slice(langMatch[0].length));
    const pageFullUrl = `${DOCS_BASE_URL}/${langMatch[1]}${served}`;
    const alternates = LANGUAGES.map(l =>
      `    <xhtml:link rel="alternate" hreflang="${l}" href="${DOCS_BASE_URL}/${l}${served}"/>`
    ).concat(`    <xhtml:link rel="alternate" hreflang="x-default" href="${DOCS_BASE_URL}/en${served}"/>`).join('\n');

    // Priority: the language index pages and get-started rank higher
    let priority = '0.7';
    if (relToDistRaw.match(/^\/?(en|ko)\/index\.html$/)) priority = '1.0';
    else if (relToDistRaw.includes('get-started')) priority = '0.9';
    else if (relToDistRaw.includes('architecture') || relToDistRaw.includes('overview')) priority = '0.8';

    sitemapUrls.push(`  <url>
    <loc>${pageFullUrl}</loc>
${alternates}
    <lastmod>${now}</lastmod>
    <changefreq>weekly</changefreq>
    <priority>${priority}</priority>
  </url>`);
  }

  const sitemapXml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"
        xmlns:xhtml="http://www.w3.org/1999/xhtml">
${sitemapUrls.join('\n')}
</urlset>`;
  fs.writeFileSync(path.join(DIST_DIR, 'sitemap.xml'), sitemapXml, 'utf-8');
  console.log(`  ${sitemapUrls.length} URLs in sitemap.xml\n`);

  // Generate robots.txt
  console.log('Generating robots.txt...');
  const robotsTxt = `User-agent: *
Allow: /
Disallow: /assets/search-index-*.json

Sitemap: ${DOCS_BASE_URL}/sitemap.xml
`;
  fs.writeFileSync(path.join(DIST_DIR, 'robots.txt'), robotsTxt, 'utf-8');
  console.log('  robots.txt generated\n');

  // Generate llms.txt: what the documentation covers and where each page is, for coding assistants
  console.log('Generating llms.txt...');
  const referenceAreas = {
    agent: 'Agents', architecture: 'Architecture', autoconfigure: 'Auto-configuration', common: 'Common',
    core: 'Core', iam: 'IAM', identity: 'Identity', soar: 'SOAR'
  };
  const sectionOf = (pagePath) => {
    if (pagePath.startsWith('docs/install/configuration/')) return 'Configuration';
    if (pagePath.startsWith('docs/install/')) return 'Install and operate';
    const reference = pagePath.match(/^docs\/reference\/([^/]+)\//);
    if (reference) return 'Reference: ' + (referenceAreas[reference[1]] || reference[1]);
    if (pagePath.startsWith('docs/')) return 'Reference';
    return 'Start here';
  };
  const sections = new Map();
  for (const page of pageCatalog.slice().sort((a, b) => a.path.localeCompare(b.path))) {
    const section = sectionOf(page.path);
    if (!sections.has(section)) sections.set(section, []);
    sections.get(section).push(`- [${page.title}](${page.url}): ${page.description}`);
  }
  const sectionOrder = ['Start here', 'Install and operate', 'Configuration'];
  const orderedSections = [...sections.keys()].sort((a, b) => {
    const ia = sectionOrder.indexOf(a), ib = sectionOrder.indexOf(b);
    if (ia !== -1 || ib !== -1) return (ia === -1 ? sectionOrder.length : ia) - (ib === -1 ? sectionOrder.length : ib);
    return a.localeCompare(b);
  });
  const llmsTxt = [
    '# CONTEXA Docs',
    '',
    `> Documentation of Contexa ${CONTEXA_VERSION}: open-source post-authentication runtime security for Spring Boot. ` +
      'Account takeover and insider misuse pass login and permission checks; Contexa assesses each protected request of ' +
      'a signed-in user or AI agent against the behavioral baseline and business context, then allows, steps up or blocks it. ' +
      'Apache License 2.0, published on Maven Central (group ai.ctxa).',
    '',
    ...orderedSections.flatMap(section => ['## ' + section, '', ...sections.get(section), '']),
    '## Elsewhere',
    '',
    `- [Product site](${SITE_BASE_URL}): what Contexa is, how it works and the published evidence`,
    `- [Live demonstration](${DEMO_BASE_URL}): run an attack and see how five security controls answer it`,
    `- [Source code](${SOURCE_REPOSITORY_URL})`,
    `- [Maven Central](${MAVEN_CENTRAL_URL})`,
    '',
    '## Notes',
    '',
    `- Every page is also available in Korean: replace /en/ with /ko/ in its address.`,
    ''
  ].join('\n');
  fs.writeFileSync(path.join(DIST_DIR, 'llms.txt'), llmsTxt, 'utf-8');
  console.log(`  ${pageCatalog.length} pages listed in llms.txt\n`);

  // The IndexNow key file, and the commit this build was made from so a deployment can be told apart from the last
  fs.writeFileSync(path.join(DIST_DIR, 'indexnow-key.txt'), INDEXNOW_KEY, 'utf-8');
  fs.writeFileSync(path.join(DIST_DIR, 'build.txt'), (process.env.VERCEL_GIT_COMMIT_SHA || 'local') + '\n', 'utf-8');

  // Verification: check for unresolved markers
  console.log('Verification...');
  let unresolvedCount = 0;
  const verifyFiles = findHtmlFiles(DIST_DIR);
  for (const file of verifyFiles) {
    let content = fs.readFileSync(file, 'utf-8');
    // Remove pre and code blocks to ignore false positive markers like docker formatting (e.g., {{.Names}})
    content = content.replace(/<pre\b[^>]*>([\s\S]*?)<\/pre>/gi, '')
                     .replace(/<code\b[^>]*>([\s\S]*?)<\/code>/gi, '');
    const markers = content.match(/\{\{[^}]+\}\}/g);
    if (markers) {
      const relPath = path.relative(DIST_DIR, file);
      console.warn(`  WARNING: ${relPath} has ${markers.length} unresolved markers: ${markers.slice(0, 3).join(', ')}`);
      unresolvedCount += markers.length;
    }
  }

  if (unresolvedCount === 0) {
    console.log('  All markers resolved!\n');
  } else {
    console.warn(`  ${unresolvedCount} unresolved markers remain\n`);
  }

  console.log(`Build complete: ${LANGUAGES.length} languages, ${verifyFiles.length} output files`);
}

if (require.main === module) {
  build();
}

module.exports = { servedPath, LANGUAGES, DOCS_BASE_URL };
