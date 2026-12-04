(() => {
  'use strict';

  const STORAGE_KEY = 'aof_vize_exam_state_v1';
  const THEME_STORAGE_KEY = 'aof_vize_theme_v1';

  const state = {
    allQuestions: [],
    courses: [],
    sections: [],
    meta: null,

    selectedCourse: 'ALL',
    selectedSection: 'ALL',
    mode: 'sequential', // 'sequential' | 'shuffle' | 'wrong'
    searchQuery: '',

    // Persisted progress: { [questionId]: { selected: 'A', isCorrect: true } }
    answers: {},
    // Persisted list of question IDs currently needing retry (answered wrong)
    wrongIds: new Set(),
    // Ephemeral retry answers made inside 'wrong' mode during current session
    retrySessionAnswers: {},
    // Current shuffled order of question IDs
    shuffledOrder: [],
  };

  // DOM References
  const dom = {
    statCorrect: document.getElementById('stat-correct'),
    statWrong: document.getElementById('stat-wrong'),
    statRemaining: document.getElementById('stat-remaining'),
    statTotal: document.getElementById('stat-total'),
    btnTheme: document.getElementById('btn-theme'),
    btnReset: document.getElementById('btn-reset'),
    courseTitle: document.getElementById('course-title'),
    examMeta: document.getElementById('exam-meta'),
    courseTabs: document.getElementById('course-tabs'),
    modeButtons: document.querySelectorAll('.mode-btn'),
    wrongModeCount: document.getElementById('wrong-mode-count'),
    searchInput: document.getElementById('search-input'),
    sectionFilters: document.getElementById('section-filters'),
    btnReshuffle: document.getElementById('btn-reshuffle'),
    listMeta: document.getElementById('list-meta'),
    questionsContainer: document.getElementById('questions-container'),
  };

  /* ------------------------------------------------------------------------
     Persistence (localStorage)
     ------------------------------------------------------------------------ */
  function loadProgress() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        state.answers = parsed.answers || {};
        state.wrongIds = new Set(Array.isArray(parsed.wrongIds) ? parsed.wrongIds : []);
      }
    } catch {
      // Ignore storage errors (e.g. private browsing restrictions)
    }
  }

  function saveProgress() {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          answers: state.answers,
          wrongIds: Array.from(state.wrongIds),
        })
      );
    } catch {
      // Ignore storage errors
    }
  }

  /* ------------------------------------------------------------------------
     Lightweight Light-Theme Python Syntax Highlighter (Zero Dependencies)
     ------------------------------------------------------------------------ */
  const PY_KEYWORDS = new Set([
    'False', 'None', 'True', 'and', 'as', 'assert', 'async', 'await', 'break',
    'class', 'continue', 'def', 'del', 'elif', 'else', 'except', 'finally',
    'for', 'from', 'global', 'if', 'import', 'in', 'is', 'lambda', 'nonlocal',
    'not', 'or', 'pass', 'raise', 'return', 'try', 'while', 'with', 'yield',
  ]);

  const PY_BUILTINS = new Set([
    'print', 'len', 'range', 'id', 'sum', 'int', 'float', 'str', 'list',
    'tuple', 'dict', 'set', 'bool', 'type', 'input', 'abs', 'min', 'max',
    'enumerate', 'zip', 'map', 'filter', 'sorted', 'open', 'round',
  ]);

  function escapeHtml(str) {
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  function highlightPython(code) {
    // Tokenize comments, strings (including curly quotes from exam PDFs), numbers, identifiers
    const tokenRegex = /(#[^\n]*|"""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|“[^”\n]*”|‘[^’\n]*’|\b\d+(?:\.\d+)?\b|\b[A-Za-z_çğıöşüÇĞİÖŞÜ][A-Za-z0-9_çğıöşüÇĞİÖŞÜ]*\b)/g;
    let result = '';
    let lastIndex = 0;
    let match;

    while ((match = tokenRegex.exec(code)) !== null) {
      if (match.index > lastIndex) {
        result += escapeHtml(code.slice(lastIndex, match.index));
      }
      const token = match[0];
      const safe = escapeHtml(token);

      if (token.startsWith('#')) {
        result += `<span class="tok-cmt">${safe}</span>`;
      } else if (
        token.startsWith('"') ||
        token.startsWith("'") ||
        token.startsWith('“') ||
        token.startsWith('‘')
      ) {
        result += `<span class="tok-str">${safe}</span>`;
      } else if (/^\d/.test(token)) {
        result += `<span class="tok-num">${safe}</span>`;
      } else if (PY_KEYWORDS.has(token)) {
        result += `<span class="tok-kw">${safe}</span>`;
      } else if (PY_BUILTINS.has(token)) {
        result += `<span class="tok-bi">${safe}</span>`;
      } else {
        result += safe;
      }

      lastIndex = tokenRegex.lastIndex;
    }

    if (lastIndex < code.length) {
      result += escapeHtml(code.slice(lastIndex));
    }
    return result;
  }

  function highlightHtml(code) {
    return escapeHtml(code).replace(
      /(&lt;\/?)([a-zA-Z][a-zA-Z0-9-]*)([\s\S]*?)(\/?&gt;)/g,
      (_, open, tag, attrs, close) => {
        const highlightedAttrs = attrs.replace(
          /([a-zA-Z-:]+)(=)(&quot;[^&]*&quot;|"[^"]*"|'[^']*')/g,
          '<span class="tok-bi">$1</span>$2<span class="tok-str">$3</span>'
        );
        return `${open}<span class="tok-kw">${tag}</span>${highlightedAttrs}${close}`;
      }
    );
  }

  function highlightCss(code) {
    return code
      .split('\n')
      .map((line) => {
        const safe = escapeHtml(line);
        // Comment
        if (/^\s*\/\*/.test(line)) {
          return `<span class="tok-cmt">${safe}</span>`;
        }
        // Property: value;
        const propMatch = safe.match(/^(\s*)([a-z-]+)(\s*:\s*)([^;]+)(;?.*)$/i);
        if (propMatch) {
          const [, indent, prop, colon, val, rest] = propMatch;
          const highlightedVal = val.replace(
            /(!important)/gi,
            '<span class="tok-kw">$1</span>'
          );
          return `${indent}<span class="tok-bi">${prop}</span>${colon}<span class="tok-str">${highlightedVal}</span>${rest}`;
        }
        // Selector {
        const selMatch = safe.match(/^(\s*)([^{}]+)(\s*\{\s*)$/);
        if (selMatch) {
          const [, indent, sel, brace] = selMatch;
          return `${indent}<span class="tok-kw">${sel}</span>${brace}`;
        }
        return safe;
      })
      .join('\n');
  }

  const CS_KEYWORDS = new Set([
    'using', 'class', 'public', 'private', 'protected', 'static', 'void',
    'new', 'var', 'int', 'string', 'String', 'bool', 'double', 'float',
    'for', 'foreach', 'in', 'while', 'if', 'else', 'try', 'catch', 'finally',
    'return', 'break', 'continue', 'namespace', 'null', 'true', 'false',
  ]);

  const CS_TYPES = new Set([
    'System', 'Collections', 'Console', 'Stack', 'Queue', 'Dictionary',
    'InvalidOperationException', 'WriteLine', 'Write', 'Push', 'Pop',
    'Peek', 'Enqueue', 'Dequeue', 'CopyTo', 'Count', 'Length', 'Key', 'Value',
  ]);

  function highlightCSharp(code) {
    const tokenRegex = /(\/\/[^\n]*|"(?:\\.|[^"\\\n])*"|\b\d+(?:\.\d+)?\b|\b[A-Za-z_çğıöşüÇĞİÖŞÜ][A-Za-z0-9_çğıöşüÇĞİÖŞÜ]*\b)/g;
    let result = '';
    let lastIndex = 0;
    let match;

    while ((match = tokenRegex.exec(code)) !== null) {
      if (match.index > lastIndex) {
        result += escapeHtml(code.slice(lastIndex, match.index));
      }
      const token = match[0];
      const safe = escapeHtml(token);

      if (token.startsWith('//')) {
        result += `<span class="tok-cmt">${safe}</span>`;
      } else if (token.startsWith('"')) {
        result += `<span class="tok-str">${safe}</span>`;
      } else if (/^\d/.test(token)) {
        result += `<span class="tok-num">${safe}</span>`;
      } else if (CS_KEYWORDS.has(token)) {
        result += `<span class="tok-kw">${safe}</span>`;
      } else if (CS_TYPES.has(token)) {
        result += `<span class="tok-bi">${safe}</span>`;
      } else {
        result += safe;
      }

      lastIndex = tokenRegex.lastIndex;
    }

    if (lastIndex < code.length) {
      result += escapeHtml(code.slice(lastIndex));
    }
    return result;
  }

  function highlightCode(code, language) {
    const lang = (language || 'python').toLowerCase();
    if (lang === 'html') return highlightHtml(code);
    if (lang === 'css') return highlightCss(code);
    if (lang === 'csharp' || lang === 'cs') return highlightCSharp(code);
    return highlightPython(code);
  }

  /* ------------------------------------------------------------------------
     Classic Exam Paper SVG Diagrams (Flowcharts & Venn Diagrams)
     ------------------------------------------------------------------------ */
  function buildDiagramEl(diagram, questionId) {
    if (!diagram) return null;

    const figure = document.createElement('figure');
    figure.className = 'diagram-figure';

    if (diagram.type === 'flowchart-xy') {
      const markerId = `arrow-${questionId}`;
      figure.innerHTML = `
        <svg viewBox="0 0 560 448" role="img" aria-label="Akış Diyagramı: Başla, x ve y girdisi, x büyüktür y koşulu, Hayır ve Evet dalları, Sonuç çıktısı, Bitir" xmlns="http://www.w3.org/2000/svg">
          <defs>
            <marker id="${markerId}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
              <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--text-primary)" />
            </marker>
          </defs>

          <!-- Başla (Oval / Terminal) -->
          <rect x="215" y="12" width="130" height="38" rx="19" ry="19" fill="var(--bg-paper)" stroke="var(--text-primary)" stroke-width="1.6" />
          <text x="280" y="36" text-anchor="middle" font-family="Georgia, serif" font-size="14" font-weight="700" fill="var(--text-primary)">Başla</text>

          <!-- Arrow: Başla -> Input -->
          <line x1="280" y1="50" x2="280" y2="72" stroke="var(--text-primary)" stroke-width="1.5" marker-end="url(#${markerId})" />

          <!-- Input Parallelogram: x, y -->
          <polygon points="222,74 352,74 338,112 208,112" fill="var(--bg-paper)" stroke="var(--text-primary)" stroke-width="1.6" />
          <text x="280" y="98" text-anchor="middle" font-family="Consolas, monospace" font-size="14" font-weight="700" fill="var(--text-primary)">x, y</text>

          <!-- Arrow: Input -> Decision -->
          <line x1="280" y1="112" x2="280" y2="136" stroke="var(--text-primary)" stroke-width="1.5" marker-end="url(#${markerId})" />

          <!-- Decision Diamond: x > y ? -->
          <polygon points="280,138 354,178 280,218 206,178" fill="var(--bg-subtle)" stroke="var(--text-primary)" stroke-width="1.6" />
          <text x="280" y="183" text-anchor="middle" font-family="Consolas, monospace" font-size="14" font-weight="700" fill="var(--text-primary)">x &gt; y ?</text>

          <!-- Left Branch (Hayır) -->
          <polyline points="206,178 120,178 120,244" fill="none" stroke="var(--text-primary)" stroke-width="1.5" marker-end="url(#${markerId})" />
          <text x="163" y="170" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="12.5" font-weight="700" fill="var(--text-primary)">Hayır</text>

          <!-- Left Process Box -->
          <rect x="20" y="246" width="200" height="46" rx="2" fill="var(--bg-paper)" stroke="var(--text-primary)" stroke-width="1.6" />
          <text x="120" y="274" text-anchor="middle" font-family="Consolas, monospace" font-size="13" font-weight="600" fill="var(--text-primary)">Sonuç = (x)² + (y × 0,7)</text>

          <!-- Right Branch (Evet) -->
          <polyline points="354,178 440,178 440,244" fill="none" stroke="var(--text-primary)" stroke-width="1.5" marker-end="url(#${markerId})" />
          <text x="397" y="170" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="12.5" font-weight="700" fill="var(--text-primary)">Evet</text>

          <!-- Right Process Box -->
          <rect x="340" y="246" width="200" height="46" rx="2" fill="var(--bg-paper)" stroke="var(--text-primary)" stroke-width="1.6" />
          <text x="440" y="274" text-anchor="middle" font-family="Consolas, monospace" font-size="13" font-weight="600" fill="var(--text-primary)">Sonuç = (x × 0,7) + (y)²</text>

          <!-- Merge Lines to Output -->
          <polyline points="120,292 120,322 280,322" fill="none" stroke="var(--text-primary)" stroke-width="1.5" />
          <polyline points="440,292 440,322 280,322" fill="none" stroke="var(--text-primary)" stroke-width="1.5" />
          <line x1="280" y1="322" x2="280" y2="342" stroke="var(--text-primary)" stroke-width="1.5" marker-end="url(#${markerId})" />

          <!-- Output Parallelogram: Sonuç -->
          <polygon points="222,344 352,344 338,382 208,382" fill="var(--bg-paper)" stroke="var(--text-primary)" stroke-width="1.6" />
          <text x="280" y="368" text-anchor="middle" font-family="Georgia, serif" font-size="14" font-weight="700" fill="var(--text-primary)">Sonuç</text>

          <!-- Arrow: Output -> Bitir -->
          <line x1="280" y1="382" x2="280" y2="402" stroke="var(--text-primary)" stroke-width="1.5" marker-end="url(#${markerId})" />

          <!-- Bitir (Oval / Terminal) -->
          <rect x="215" y="404" width="130" height="36" rx="18" ry="18" fill="var(--bg-paper)" stroke="var(--text-primary)" stroke-width="1.6" />
          <text x="280" y="427" text-anchor="middle" font-family="Georgia, serif" font-size="14" font-weight="700" fill="var(--text-primary)">Bitir</text>
        </svg>
        <figcaption class="diagram-figure__caption">Akış Diyagramı</figcaption>
      `;
      return figure;
    }

    if (diagram.type === 'venn-b-minus-a') {
      figure.classList.add('diagram-figure--venn');
      const maskId = `venn-mask-${questionId}`;
      const hatchId = `venn-hatch-${questionId}`;
      figure.innerHTML = `
        <svg viewBox="0 0 380 216" role="img" aria-label="Venn Şeması: A ve B kümelerinden yalnızca B'ye ait sağ bölge taralı" xmlns="http://www.w3.org/2000/svg">
          <defs>
            <pattern id="${hatchId}" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <rect width="8" height="8" fill="#4B5563" />
              <line x1="0" y1="0" x2="0" y2="8" stroke="#1F2937" stroke-width="2" />
            </pattern>
            <mask id="${maskId}">
              <rect x="0" y="0" width="380" height="216" fill="#FFFFFF" />
              <circle cx="145" cy="116" r="68" fill="#000000" />
            </mask>
          </defs>

          <!-- Outer Universal Box -->
          <rect x="14" y="14" width="352" height="188" rx="3" fill="var(--bg-paper)" stroke="var(--border-normal)" stroke-width="1.2" />

          <!-- Shaded B \ A region -->
          <circle cx="235" cy="116" r="68" fill="url(#${hatchId})" mask="url(#${maskId})" />

          <!-- Crisp Circle Outlines -->
          <circle cx="145" cy="116" r="68" fill="none" stroke="var(--text-primary)" stroke-width="1.8" />
          <circle cx="235" cy="116" r="68" fill="none" stroke="var(--text-primary)" stroke-width="1.8" />

          <!-- Set Labels -->
          <text x="92" y="42" text-anchor="middle" font-family="Georgia, serif" font-size="18" font-weight="700" fill="var(--text-primary)">A</text>
          <text x="288" y="42" text-anchor="middle" font-family="Georgia, serif" font-size="18" font-weight="700" fill="var(--text-primary)">B</text>
        </svg>
        <figcaption class="diagram-figure__caption">Venn Şeması</figcaption>
      `;
      return figure;
    }

    // Fallback for any future generic diagram description
    const p = document.createElement('p');
    p.className = 'diagram-figure__caption';
    p.textContent = `[${diagram.title || 'Diyagram'}: ${diagram.raw}]`;
    figure.appendChild(p);
    return figure;
  }

  /* ------------------------------------------------------------------------
     Helpers
     ------------------------------------------------------------------------ */
  function shuffleArray(arr) {
    const copy = arr.slice();
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }

  function normalizeForSearch(text) {
    return (text || '').toLocaleLowerCase('tr-TR');
  }

  function getCourseFilteredQuestions() {
    if (state.selectedCourse === 'ALL') return state.allQuestions;
    return state.allQuestions.filter((q) => q.course === state.selectedCourse);
  }

  function getVisibleQuestions() {
    let list = getCourseFilteredQuestions();

    // Filter by section (matches any section tag where the question appeared)
    if (state.selectedSection !== 'ALL') {
      list = list.filter((q) =>
        Array.isArray(q.sections)
          ? q.sections.includes(state.selectedSection)
          : q.section === state.selectedSection
      );
    }

    // Filter by mode
    if (state.mode === 'wrong') {
      list = list.filter(
        (q) => state.wrongIds.has(q.id) || Boolean(state.retrySessionAnswers[q.id])
      );
    }

    // Filter by search query
    const query = normalizeForSearch(state.searchQuery.trim());
    if (query) {
      list = list.filter((q) => {
        const haystack = [
          q.questionText,
          q.codeBlock || '',
          Object.values(q.options || {}).join(' '),
          q.explanation || '',
          (q.sections || []).join(' '),
        ]
          .join(' ')
          .toLocaleLowerCase('tr-TR');
        return haystack.includes(query);
      });
    }

    // Apply shuffle order if in shuffle mode
    if (state.mode === 'shuffle') {
      const orderIndex = new Map(state.shuffledOrder.map((id, idx) => [id, idx]));
      list = list.slice().sort((a, b) => {
        const ia = orderIndex.has(a.id) ? orderIndex.get(a.id) : 999999;
        const ib = orderIndex.has(b.id) ? orderIndex.get(b.id) : 999999;
        return ia - ib;
      });
    }

    return list;
  }

  /* ------------------------------------------------------------------------
     Rendering
     ------------------------------------------------------------------------ */
  function updateStats() {
    const pool = getCourseFilteredQuestions();
    const total = pool.length;
    let correct = 0;
    let wrong = 0;
    let wrongInPool = 0;

    for (const q of pool) {
      if (state.wrongIds.has(q.id)) wrongInPool++;
      const ans = state.answers[q.id];
      if (!ans) continue;
      if (ans.isCorrect) correct++;
      else wrong++;
    }

    const remaining = Math.max(0, total - correct - wrong);

    dom.statCorrect.textContent = String(correct);
    dom.statWrong.textContent = String(wrong);
    dom.statRemaining.textContent = String(remaining);
    dom.statTotal.textContent = String(total);
    dom.wrongModeCount.textContent = String(wrongInPool);
  }

  function renderSectionFilters() {
    const pool = getCourseFilteredQuestions();
    const preferredOrder =
      state.selectedCourse !== 'ALL' &&
      state.meta &&
      state.meta.courseStats &&
      state.meta.courseStats[state.selectedCourse]
        ? state.meta.courseStats[state.selectedCourse].sections
        : state.sections;

    const availableSections = [];
    for (const sec of preferredOrder) {
      if (pool.some((q) => (q.sections || [q.section]).includes(sec))) {
        availableSections.push(sec);
      }
    }

    const buttons = [
      { key: 'ALL', label: `Tümü (${pool.length})` },
      ...availableSections.map((sec) => {
        const count = pool.filter((q) => (q.sections || [q.section]).includes(sec)).length;
        return { key: sec, label: `${sec} (${count})` };
      }),
    ];

    dom.sectionFilters.innerHTML = '';
    for (const item of buttons) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'filter-btn' + (state.selectedSection === item.key ? ' is-active' : '');
      btn.textContent = item.label;
      btn.dataset.section = item.key;
      btn.addEventListener('click', () => {
        state.selectedSection = item.key;
        renderSectionFilters();
        renderQuestions();
      });
      dom.sectionFilters.appendChild(btn);
    }
  }

  function renderCourseHeader() {
    if (state.courses.length > 1) {
      dom.courseTabs.hidden = false;
      dom.courseTabs.innerHTML = '';

      const tabItems = [
        { key: 'ALL', label: `Tüm Dersler (${state.allQuestions.length})` },
        ...state.courses.map((c) => {
          const count = state.allQuestions.filter((q) => q.course === c).length;
          return { key: c, label: `${c} (${count})` };
        }),
      ];

      for (const item of tabItems) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.role = 'tab';
        const isActive = state.selectedCourse === item.key;
        btn.className = 'course-tab' + (isActive ? ' is-active' : '');
        btn.setAttribute('aria-selected', String(isActive));
        btn.textContent = item.label;
        btn.addEventListener('click', () => {
          if (state.selectedCourse === item.key) return;
          state.selectedCourse = item.key;
          state.selectedSection = 'ALL';
          state.retrySessionAnswers = {};
          renderCourseHeader();
          renderSectionFilters();
          updateStats();
          renderQuestions();
        });
        dom.courseTabs.appendChild(btn);
      }
    } else {
      dom.courseTabs.hidden = true;
    }

    const activeCourse =
      state.selectedCourse === 'ALL'
        ? state.courses.length === 1
          ? state.courses[0]
          : 'Tüm Dersler'
        : state.selectedCourse;

    dom.courseTitle.textContent = `${activeCourse} — Vize Çalışma Kağıdı`;

    if (state.meta) {
      const stats =
        state.selectedCourse !== 'ALL' &&
        state.meta.courseStats &&
        state.meta.courseStats[state.selectedCourse]
          ? state.meta.courseStats[state.selectedCourse]
          : state.meta;
      dom.examMeta.textContent = `${stats.uniqueQuestions} benzersiz soru (${stats.totalRawQuestions} ham sorudan ${stats.duplicatesRemoved} mükerrer soru tekilleştirildi)`;
    }
  }

  function createQuestionCard(question, displayIndex) {
    const article = document.createElement('article');
    article.className = 'question-card';
    article.dataset.questionId = question.id;

    // Determine active answer state for this card
    const currentAnswer =
      state.mode === 'wrong'
        ? state.retrySessionAnswers[question.id] || null
        : state.answers[question.id] || null;

    // Header: Question Number & Section Tags
    const header = document.createElement('div');
    header.className = 'question-card__header';

    const numEl = document.createElement('span');
    numEl.className = 'question-card__number';
    numEl.textContent = `Soru ${displayIndex + 1}`;
    header.appendChild(numEl);

    const tagsWrap = document.createElement('div');
    tagsWrap.className = 'question-card__tags';

    if (state.selectedCourse === 'ALL' && state.courses.length > 1 && question.course) {
      const courseTag = document.createElement('span');
      courseTag.className = 'tag tag--repeat';
      courseTag.textContent = question.course;
      tagsWrap.appendChild(courseTag);
    }

    const sections = question.sections && question.sections.length ? question.sections : [question.section];
    for (const sec of sections) {
      const tag = document.createElement('span');
      tag.className = 'tag';
      tag.textContent = sec;
      tagsWrap.appendChild(tag);
    }

    if (question.occurrences && question.occurrences > 1) {
      const repTag = document.createElement('span');
      repTag.className = 'tag tag--repeat';
      repTag.title = `Bu soru kaynak dosyada ${question.occurrences} kez geçti.`;
      repTag.textContent = `${question.occurrences}× çıktı`;
      tagsWrap.appendChild(repTag);
    }

    header.appendChild(tagsWrap);
    article.appendChild(header);

    // Optional Code Block (rendered before question text if question refers to "Yukarıdaki/Şekildeki kod",
    // otherwise after — wait: in exam papers, showing code right above or below works best when consistent.
    // Let's detect if text starts with "Aşağıda" vs "Yukarıdaki/Şekildeki"!)
    const codeFirst =
      question.codeBlock &&
      !/^Aşağıda(?:ki)?\s+(?:ifadeleri|görülen)/i.test(question.questionText.trim());

    const buildCodeEl = () => {
      const pre = document.createElement('pre');
      pre.className = 'code-block';
      const codeEl = document.createElement('code');
      codeEl.innerHTML = highlightCode(question.codeBlock, question.codeLanguage);
      pre.appendChild(codeEl);
      return pre;
    };

    const textEl = document.createElement('p');
    textEl.className = 'question-card__text';
    textEl.textContent = question.questionText;

    if (question.diagram) {
      const diagEl = buildDiagramEl(question.diagram, question.id);
      if (diagEl) article.appendChild(diagEl);
    }

    if (question.codeBlock && codeFirst) {
      article.appendChild(buildCodeEl());
      article.appendChild(textEl);
    } else {
      article.appendChild(textEl);
      if (question.codeBlock) {
        article.appendChild(buildCodeEl());
      }
    }

    // Options List
    const optionsList = document.createElement('ul');
    optionsList.className = 'options-list';

    const optionKeys = ['A', 'B', 'C', 'D', 'E'].filter((k) => question.options && question.options[k] !== undefined);

    for (const letter of optionKeys) {
      const li = document.createElement('li');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'option-btn';
      btn.dataset.letter = letter;

      const letterBadge = document.createElement('span');
      letterBadge.className = 'option-btn__letter';
      letterBadge.textContent = letter;

      const optText = document.createElement('span');
      const rawOpt = question.options[letter];
      optText.className = 'option-btn__text' + (rawOpt.includes('\n') ? ' is-multiline-code' : '');
      optText.textContent = rawOpt;

      const statusSpan = document.createElement('span');
      statusSpan.className = 'option-btn__status';

      btn.appendChild(letterBadge);
      btn.appendChild(optText);
      btn.appendChild(statusSpan);

      if (currentAnswer) {
        applyOptionVisualState(btn, statusSpan, letter, currentAnswer.selected, question.correctAnswer);
        btn.disabled = true;
      } else {
        btn.addEventListener('click', () => handleAnswer(question, letter, article));
      }

      li.appendChild(btn);
      optionsList.appendChild(li);
    }

    article.appendChild(optionsList);

    // Collapsible Explanation ("Anlat")
    if (question.explanation) {
      const footer = document.createElement('div');
      footer.className = 'question-card__footer';

      const expId = `exp-${question.id}`;
      const toggleBtn = document.createElement('button');
      toggleBtn.type = 'button';
      toggleBtn.className = 'explain-toggle';
      toggleBtn.setAttribute('aria-expanded', 'false');
      toggleBtn.setAttribute('aria-controls', expId);
      toggleBtn.innerHTML = 'Anlat <span class="explain-toggle__chevron" aria-hidden="true">▾</span>';

      const expBox = document.createElement('div');
      expBox.id = expId;
      expBox.className = 'explanation-box';
      expBox.hidden = true;
      const isMultiLineExp = question.explanation.includes('\n');
      expBox.innerHTML = isMultiLineExp
        ? `<span class="explanation-box__label">Detaylı Anlatım:</span>\n${escapeHtml(question.explanation)}`
        : `<span class="explanation-box__label">Kısa Anlatım:</span>${escapeHtml(question.explanation)}`;

      toggleBtn.addEventListener('click', () => {
        const isOpen = !expBox.hidden;
        expBox.hidden = isOpen;
        toggleBtn.setAttribute('aria-expanded', String(!isOpen));
        toggleBtn.innerHTML = isOpen
          ? 'Anlat <span class="explain-toggle__chevron" aria-hidden="true">▾</span>'
          : 'Anlatımı Gizle <span class="explain-toggle__chevron" aria-hidden="true">▾</span>';
      });

      footer.appendChild(toggleBtn);
      footer.appendChild(expBox);
      article.appendChild(footer);
    }

    return article;
  }

  function applyOptionVisualState(btn, statusSpan, letter, selectedLetter, correctLetter) {
    if (letter === correctLetter) {
      btn.classList.add('is-correct');
      statusSpan.textContent = '✓ Doğru';
    } else if (letter === selectedLetter && selectedLetter !== correctLetter) {
      btn.classList.add('is-wrong');
      statusSpan.textContent = '✕ Yanlış';
    } else {
      btn.classList.add('is-muted');
      statusSpan.textContent = '';
    }
  }

  function handleAnswer(question, selectedLetter, cardEl) {
    const isCorrect = selectedLetter === question.correctAnswer;

    // Update persisted state
    state.answers[question.id] = { selected: selectedLetter, isCorrect };

    if (isCorrect) {
      state.wrongIds.delete(question.id);
    } else {
      state.wrongIds.add(question.id);
    }

    if (state.mode === 'wrong') {
      state.retrySessionAnswers[question.id] = { selected: selectedLetter, isCorrect };
    }

    saveProgress();
    updateStats();

    // Lock and highlight options immediately in-place (no scroll jump!)
    const optionButtons = cardEl.querySelectorAll('.option-btn');
    optionButtons.forEach((btn) => {
      const letter = btn.dataset.letter;
      const statusSpan = btn.querySelector('.option-btn__status');
      btn.disabled = true;
      applyOptionVisualState(btn, statusSpan, letter, selectedLetter, question.correctAnswer);
    });
  }

  function renderQuestions() {
    const visible = getVisibleQuestions();

    dom.btnReshuffle.hidden = state.mode !== 'shuffle';

    const modeLabel =
      state.mode === 'sequential'
        ? 'Sırayla Çöz'
        : state.mode === 'shuffle'
          ? 'Karışık Çöz'
          : 'Yanlış Yaptıklarımı Tekrar Çöz';

    dom.listMeta.textContent = `${visible.length} soru gösteriliyor · Mod: ${modeLabel}${
      state.selectedSection !== 'ALL' ? ` · Bölüm: ${state.selectedSection}` : ''
    }`;

    dom.questionsContainer.innerHTML = '';

    if (visible.length === 0) {
      const p = document.createElement('p');
      p.className = 'empty-state';
      if (state.mode === 'wrong' && state.wrongIds.size === 0) {
        p.textContent = 'Henüz yanlış yaptığınız bir soru yok. Harika gidiyorsunuz!';
      } else if (state.searchQuery.trim()) {
        p.textContent = `"${state.searchQuery.trim()}" aramasına uygun soru bulunamadı.`;
      } else {
        p.textContent = 'Bu filtreye uygun soru bulunamadı.';
      }
      dom.questionsContainer.appendChild(p);
      return;
    }

    const fragment = document.createDocumentFragment();
    visible.forEach((q, idx) => {
      fragment.appendChild(createQuestionCard(q, idx));
    });
    dom.questionsContainer.appendChild(fragment);
  }

  /* ------------------------------------------------------------------------
     Theme Toggle (Off-White Light / Dark Mode)
     ------------------------------------------------------------------------ */
  function applyTheme(theme) {
    const isDark = theme === 'dark';
    if (isDark) {
      document.documentElement.setAttribute('data-theme', 'dark');
    } else {
      document.documentElement.removeAttribute('data-theme');
    }
    if (dom.btnTheme) {
      dom.btnTheme.textContent = isDark ? '☀ Açık Mod' : '☾ Koyu Mod';
      dom.btnTheme.setAttribute('aria-pressed', String(isDark));
    }
    try {
      localStorage.setItem(THEME_STORAGE_KEY, isDark ? 'dark' : 'light');
    } catch {
      // Ignore storage errors
    }
  }

  function initTheme() {
    let saved = 'light';
    try {
      if (localStorage.getItem(THEME_STORAGE_KEY) === 'dark') saved = 'dark';
    } catch {
      // Ignore storage errors
    }
    applyTheme(saved);
    if (dom.btnTheme) {
      dom.btnTheme.addEventListener('click', () => {
        const currentDark = document.documentElement.getAttribute('data-theme') === 'dark';
        applyTheme(currentDark ? 'light' : 'dark');
      });
    }
  }

  /* ------------------------------------------------------------------------
     Event Listeners
     ------------------------------------------------------------------------ */
  function bindEvents() {
    dom.modeButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextMode = btn.dataset.mode;
        if (nextMode === state.mode) return;

        state.mode = nextMode;
        state.retrySessionAnswers = {};

        if (nextMode === 'shuffle') {
          state.shuffledOrder = shuffleArray(state.allQuestions.map((q) => q.id));
        }

        dom.modeButtons.forEach((b) => {
          const active = b.dataset.mode === nextMode;
          b.classList.toggle('is-active', active);
          b.setAttribute('aria-selected', String(active));
        });

        renderQuestions();
      });
    });

    dom.btnReshuffle.addEventListener('click', () => {
      state.shuffledOrder = shuffleArray(state.allQuestions.map((q) => q.id));
      renderQuestions();
    });

    dom.searchInput.addEventListener('input', (e) => {
      state.searchQuery = e.target.value;
      renderQuestions();
    });

    dom.btnReset.addEventListener('click', () => {
      const pool = getCourseFilteredQuestions();
      const poolIds = pool.map((q) => q.id);
      const answeredInPool = poolIds.filter((id) => Boolean(state.answers[id]));
      if (answeredInPool.length === 0) return;

      const scopeLabel =
        state.selectedCourse === 'ALL' ? 'tüm derslerdeki' : `"${state.selectedCourse}" dersindeki`;
      const confirmed = window.confirm(
        `${scopeLabel} işaretlediğiniz ${answeredInPool.length} sorunun cevabı sıfırlanacak. Emin misiniz?`
      );
      if (!confirmed) return;

      for (const id of answeredInPool) {
        delete state.answers[id];
        state.wrongIds.delete(id);
        delete state.retrySessionAnswers[id];
      }
      saveProgress();
      updateStats();
      renderQuestions();
    });
  }

  /* ------------------------------------------------------------------------
     Bootstrap Data Loading
     ------------------------------------------------------------------------ */
  async function loadQuestionData() {
    try {
      const res = await fetch('./questions.json', { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch {
      if (window.__QUESTIONS_DATA__) {
        return window.__QUESTIONS_DATA__;
      }
      throw new Error('questions.json yüklenemedi.');
    }
  }

  async function init() {
    initTheme();
    loadProgress();
    bindEvents();

    try {
      const data = await loadQuestionData();
      state.meta = data.meta || null;
      state.allQuestions = Array.isArray(data.questions) ? data.questions : [];
      state.courses =
        data.meta && Array.isArray(data.meta.courses)
          ? data.meta.courses
          : [...new Set(state.allQuestions.map((q) => q.course))];
      state.sections =
        data.meta && Array.isArray(data.meta.sections)
          ? data.meta.sections
          : [...new Set(state.allQuestions.flatMap((q) => q.sections || [q.section]))];

      state.shuffledOrder = shuffleArray(state.allQuestions.map((q) => q.id));

      renderCourseHeader();
      renderSectionFilters();
      updateStats();
      renderQuestions();
    } catch (err) {
      dom.questionsContainer.innerHTML = `<p class="empty-state">Veri yüklenirken hata oluştu: ${escapeHtml(
        err.message
      )}</p>`;
    }
  }

  init();
})();
