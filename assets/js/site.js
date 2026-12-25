/* docs.ctxa.ai: everything a page does in the browser. Documents are complete without it. */
(() => {
  const $ = (s, root = document) => root.querySelector(s), $$ = (s, root = document) => [...root.querySelectorAll(s)];
  const lang = document.documentElement.lang, ko = lang === 'ko';
  const T = ko
    ? { copy: '복사', copied: '복사 완료', none: '일치하는 문서나 설정이 없습니다. 이름의 일부만 입력하여 다시 검색합니다.', setting: '설정, 기본값', failed: '검색 자료를 불러오지 못했습니다. 화면을 새로 고칩니다.',
      type: '형식', doc: '설명 문서', count: (n) => n + '개', more: '개 더 보기',
      off: '현재 동작하지 않음', since: '0.3.0 다음 배포부터', tag: '사용 중단 예정', empty: '일치하는 설정이 없습니다. 이름의 일부만 입력하거나 분류를 전체로 변경합니다.',
      types: { String: '문자열', Boolean: '참 또는 거짓', boolean: '참 또는 거짓', Integer: '정수', int: '정수', Long: '정수', long: '정수', Double: '실수', double: '실수', Duration: '기간', List: '목록' } }
    : { copy: 'Copy', copied: 'Copied', none: 'No document or setting matches. Try part of the name.', setting: 'Setting, default', failed: 'The search data could not be loaded. Reload the page.',
      type: 'Type', doc: 'Explained in', count: (n) => n + ' settings', more: ' more',
      off: 'No effect today', since: 'After 0.3.0', tag: 'Deprecated', empty: 'No setting matches. Try part of the name, or change the group to All.', types: {} };
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';');
  const hit = (s, q) => {
    const i = q ? s.toLowerCase().indexOf(q) : -1;
    return i < 0 ? esc(s) : esc(s.slice(0, i)) + '<mark>' + esc(s.slice(i, i + q.length)) + '</mark>' + esc(s.slice(i + q.length));
  };
  const store = (key, value) => { try { localStorage.setItem(key, value); } catch { /* private mode */ } };
  const loaded = {};
  const load = (name) => loaded[name] ??= fetch(`/assets/${name}-${lang}.json`).then((r) => { if (!r.ok) throw r; return r.json(); }).catch((e) => { delete loaded[name]; throw e; });

  // Contents, language, light and dark
  const side = $('.side'), menu = $('.menu');
  menu.onclick = () => menu.setAttribute('aria-expanded', side.classList.toggle('open'));
  const here = $('[aria-current]', side);
  if (here && here.offsetTop > side.clientHeight - 80) side.scrollTop = here.offsetTop - side.clientHeight / 2;
  $('.lang').onclick = (e) => { store('contexa-lang', e.currentTarget.dataset.lang); e.currentTarget.hash = location.hash; };
  $('.theme').onclick = () => {
    const root = document.documentElement;
    const dark = root.dataset.theme ? root.dataset.theme === 'dark' : matchMedia('(prefers-color-scheme:dark)').matches;
    root.dataset.theme = dark ? 'light' : 'dark';
    store('contexa-theme', root.dataset.theme);
  };

  // The heading being read, marked in the list on the right
  const marks = $$('.toc a').map((a) => [a, document.getElementById(decodeURIComponent(a.hash.slice(1)))]).filter((m) => m[1]);
  if (marks.length) {
    let waiting = false;
    const mark = () => {
      waiting = false;
      const bottom = innerHeight + scrollY >= document.documentElement.scrollHeight - 4;
      const now = bottom ? marks.at(-1) : marks.filter((m) => m[1].getBoundingClientRect().top < 140).at(-1) || marks[0];
      for (const m of marks) m[0].classList.toggle('on', m === now);
    };
    addEventListener('scroll', () => { if (!waiting) { waiting = true; requestAnimationFrame(mark); } }, { passive: true });
    mark();
  }

  // A link into a closed section opens it
  const reveal = () => {
    const target = document.getElementById(decodeURIComponent(location.hash.slice(1)));
    const closed = target?.closest('details:not([open])');
    if (closed) { closed.open = true; target.scrollIntoView(); }
  };
  addEventListener('hashchange', reveal);
  reveal();

  document.addEventListener('click', (e) => {
    const copy = e.target.closest('[data-copy]');
    if (copy) {
      const text = $('pre:not([hidden])', copy.closest('.code'));
      navigator.clipboard?.writeText(text.textContent.replace(/\n$/, '')).then(() => {
        const label = copy.textContent;
        copy.textContent = T.copied;
        setTimeout(() => { copy.textContent = label; }, 1500);
      }, () => getSelection().selectAllChildren(text));
    }
    const tab = e.target.closest('[role=tab]');
    if (tab) {
      const tabs = [...tab.parentNode.children], samples = $$('pre', tab.closest('.code'));
      tabs.forEach((t, i) => { t.setAttribute('aria-selected', t === tab); samples[i].hidden = t !== tab; });
    }
    // A step of a flow chart and its explanation are marked together
    const step = e.target.closest('.chart [data-i]');
    if (step) for (const s of $$('[data-i]', step.closest('.chart'))) s.classList.toggle('on', s.dataset.i === step.dataset.i);
    if (!e.target.closest('.find')) close();
  });

  // Search: documents and their sections, then settings
  const box = $('.find input'), hits = $('.hits');
  const close = () => { hits.hidden = true; box.setAttribute('aria-expanded', 'false'); };
  if (innerWidth < 600) box.placeholder = box.dataset.short;
  const search = async () => {
    const q = box.value.trim().toLowerCase().replace(/\s+/g, ' ');
    if (!q) return close();
    let pages, settings;
    try { [pages, settings] = await Promise.all([load('search'), load('settings')]); } catch {
      hits.innerHTML = `<p>${T.failed}</p>`; hits.hidden = false; return;
    }
    if (q !== box.value.trim().toLowerCase().replace(/\s+/g, ' ')) return;
    const words = q.split(' ');
    const all = (text) => { const t = text.toLowerCase(); return words.every((w) => t.includes(w)); };
    const found = [];
    for (const page of pages) {
      for (const [id, title, text] of page.s) {
        const inTitle = all(title || page.t), near = all(page.t + ' ' + title);
        if (!inTitle && !near && !all(page.t + ' ' + title + ' ' + text)) continue;
        const rank = (id ? 0 : inTitle ? 60 : 0) + (inTitle ? 40 : near ? 20 : 0) + (text.toLowerCase().includes(q) ? 10 : 0) + ((title || page.t).toLowerCase().startsWith(q) ? 15 : 0);
        found.push({ rank, page, id, title, text });
      }
    }
    found.sort((a, b) => b.rank - a.rank);
    const perPage = new Map(), shown = found.filter((f) => { const n = perPage.get(f.page) || 0; perPage.set(f.page, n + 1); return n < 3; }).slice(0, 9);
    const looksLikeKey = /[.\-]/.test(q);
    const keys = settings.filter((s) => s[0].toLowerCase().includes(q) || (!looksLikeKey && s[4] && all(s[4]))).sort((a, b) => a[3].includes('off') - b[3].includes('off')).slice(0, looksLikeKey ? 10 : 4);
    const around = (text) => {
      const i = text.toLowerCase().indexOf(words[0]);
      return i < 0 ? '' : `<span>${hit((i > 30 ? '…' : '') + text.slice(Math.max(0, i - 30), i + 90), words[0])}</span>`;
    };
    const documents = shown.map((f) => `<a role="option" href="${f.page.p}${f.id ? '#' + f.id : ''}">${hit(f.title || f.page.t, words[0])}<small>${esc(f.title ? [f.page.g, f.page.t].filter(Boolean).join(' / ') : f.page.g)}</small>${around(f.text)}</a>`);
    const list = keys.map((s) => `<a role="option" href="/${lang}/docs/install/configuration/index-all#${s[0]}"><code>${hit(s[0], q)}</code><small>${T.setting} ${esc(short(s[1], 48))}</small></a>`);
    hits.innerHTML = (looksLikeKey ? [...list, ...documents] : [...documents, ...list]).join('') || `<p>${T.none}</p>`;
    hits.hidden = false;
    box.setAttribute('aria-expanded', 'true');
  };
  box.addEventListener('input', search);
  box.addEventListener('focus', () => { load('search').catch(() => {}); if (box.value) search(); });
  hits.addEventListener('click', (e) => { if (e.target.closest('a')) close(); });
  addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); box.focus(); box.select(); }
    if (e.key === 'Escape') { close(); if (document.activeElement === box) box.blur(); }
    if (document.activeElement !== box || hits.hidden) return;
    const links = $$('a', hits), at = links.findIndex((a) => a.classList.contains('on'));
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      links[at]?.classList.remove('on');
      const to = links[(at + (e.key === 'ArrowDown' ? 1 : -1) + links.length) % links.length];
      to?.classList.add('on');
      to?.scrollIntoView({ block: 'nearest' });
    }
    if (e.key === 'Enter' && links.length) (links[at] || links[0]).click();
  });

  const short = (text, length) => (text.length > length ? text.slice(0, length) + '…' : text);

  // The document of all settings: the table becomes a list that can be searched
  const table = $('.all-settings');
  if (table) load('settings').then((settings) => {
    const groupOf = (name) => { const p = name.split('.'); return p.slice(0, p[1] === 'security' || p[1] === 'iam' ? 3 : 2).join('.'); };
    const counts = new Map();
    for (const s of settings) counts.set(groupOf(s[0]), (counts.get(groupOf(s[0])) || 0) + 1);
    const groups = [...counts].filter(([, n]) => n > 2).map(([g]) => g);
    const app = $('#settings-app');
    app.hidden = false;
    table.closest('.scroll').hidden = true;
    const q = $('input[type=search]', app), group = $('select', app), live = $('input[type=checkbox]', app), out = $('.set', app), plus = $('.plus', app);
    group.insertAdjacentHTML('beforeend', groups.map((g) => `<option>${esc(g)}</option>`).join(''));
    let limit = 50;
    const yaml = (name, v) => name.split('.').map((part, i, all) => '  '.repeat(i) + part + ':' + (i === all.length - 1 ? (v ? ' ' + v : '') : '')).join('\n');
    const entry = ([name, v, type, state, use, page, href, sample], needle, open) => {
      return `<details${open ? ' open' : ''} id="${esc(name)}"><summary><div><b>${hit(name, needle)}</b>${state.includes('off') ? ` <em class="off">${T.off}</em>` : ''}${state.includes('since') ? ` <em class="since">${T.since}</em>` : ''}${state.includes('tag') ? ` <em class="tag">${T.tag}</em>` : ''}${use ? `<p>${hit(use, needle)}</p>` : ''}</div><div class="v">${esc(short(v, 80))}</div></summary><div class="in"><p>${T.type}: ${esc(T.types[type] || type)}${href ? `<br>${T.doc}: <a href="${href}">${esc(page)}</a>` : ''}</p><div class="code"><header>application.yml<button type="button" data-copy>${T.copy}</button></header><pre tabindex="0"><code>${esc(yaml(name, sample))}</code></pre></div></div></details>`;
    };
    const draw = (opened) => {
      const needle = q.value.trim().toLowerCase();
      const list = settings.filter((s) => (!live.checked || !s[3].includes('off') || s[0] === opened) && (!group.value || s[0] === group.value || s[0].startsWith(group.value + '.')) && (!needle || (s[0] + ' ' + s[4]).toLowerCase().includes(needle)));
      $('output', app).textContent = T.count(list.length);
      out.innerHTML = list.slice(0, limit).map((s) => entry(s, needle, s[0] === opened)).join('') || `<p>${T.empty}</p>`;
      plus.hidden = list.length <= limit;
      plus.textContent = Math.min(50, list.length - limit) + T.more;
    };
    const again = () => { limit = 50; draw(); };
    q.addEventListener('input', again);
    group.addEventListener('change', again);
    live.addEventListener('change', again);
    plus.onclick = () => { limit += 50; draw(); };
    const fromAddress = () => {
      // An address names one setting (#contexa.enabled) or a group of the table (#contexa-saas).
      const hash = decodeURIComponent(location.hash.slice(1)), one = settings.find((s) => s[0] === hash);
      const prefix = settings.map((s) => s[0].split('.').slice(0, 2).join('.')).find((g) => g.replace(/\W+/g, '-') === hash);
      const name = one ? hash : prefix;
      if (!name) return draw();
      q.value = name;
      group.value = '';
      draw(one && name);
      if (one) document.getElementById(name)?.scrollIntoView({ block: 'center' });
    };
    addEventListener('hashchange', fromAddress);
    fromAddress();
  }).catch(() => { /* the table stays */ });
})();
