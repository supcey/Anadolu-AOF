import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

/**
 * Normalizes a section header into a concise, consistent display label.
 */
function normalizeSectionName(raw) {
  const cleaned = raw
    .replace(/^BÖLÜM\s*\d+\s*:\s*/i, '')
    .replace(/\(\s*\d+\s*SORU\s*\)/i, '')
    .trim();

  if (/KENDİMİZİ\s+SINAYALIM/i.test(cleaned)) {
    return 'Kendimizi Sınayalım';
  }
  if (/ALIŞTIRMA\s+SORULARI/i.test(cleaned)) {
    return 'Alıştırma Soruları';
  }
  const denemeMatch = cleaned.match(/DENEME(?:\s+SINAV(?:I|LARI)?)?(?:\s+SORULARI)?\s*(\d+)/i);
  if (denemeMatch) {
    return `Deneme ${denemeMatch[1]}`;
  }
  const bolumTopicMatch = cleaned.match(/^BÖLÜM\s*(\d+)\s*[-–:]\s*(.+)$/i);
  if (bolumTopicMatch) {
    return `Bölüm ${bolumTopicMatch[1]} - ${bolumTopicMatch[2].trim()}`;
  }
  return cleaned;
}

/**
 * Extracts course name from a document title line if === DERS: ... === is not used.
 */
function extractCourseFromBanner(text, fallbackFileName) {
  const bannerMatch = text.match(/AÖF\s+[^-\r\n]+-\s*([^\r\n]+?)(?:\s+VİZE|\s+FİNAL|\s+SORU\s+BANKASI|$)/i);
  if (bannerMatch) {
    return bannerMatch[1]
      .trim()
      .toLocaleLowerCase('tr-TR')
      .replace(/(^|\s)\S/g, (ch) => ch.toLocaleUpperCase('tr-TR'));
  }
  return path.basename(fallbackFileName, path.extname(fallbackFileName));
}

/**
 * Heuristic to detect whether an unfenced line is Python code rather than Turkish prose.
 */
function isPythonCodeLine(line) {
  const trimmed = line.trim();
  if (!trimmed) return false;

  // Indented lines are almost always code blocks in these exams
  if (/^\s{2,}|\t/.test(line)) return true;

  // Explicit Python statements / keywords
  if (/^(def|class|for|while|if|elif|else|try|except|finally|with|import|from|return|global|nonlocal|pass|break|continue|lambda|assert|raise|del|yield)\b/.test(trimmed)) {
    // Guard against Turkish sentences starting with "for" etc. (none in Turkish, except maybe "import"?)
    if (/^(else|try|finally)\s*:/.test(trimmed)) return true;
    if (/^(def|for|while|if|elif|class|with|import|from|return|global)\s+/.test(trimmed)) return true;
    if (/^(while|if|elif)\s*\(/.test(trimmed)) return true;
  }

  // print(...) or standalone function/method calls like test(), bacon(), y.append(4), kume.add(2)
  if (/^print\s*\(/.test(trimmed)) return true;
  if (/^[a-zA-ZçğıöşüÇĞİÖŞÜ_][\wçğıöşüÇĞİÖŞÜ]*(\.[a-zA-Z_]\w*)?\s*\([^)]*\)\s*;?$/.test(trimmed)) return true;

  // Variable assignment: x = 10, a, b = 1, 2, aTuple[1] = 800, x += 2
  if (/^[a-zA-ZçğıöşüÇĞİÖŞÜ_][\wçğıöşüÇĞİÖŞÜ]*(\s*,\s*[a-zA-ZçğıöşüÇĞİÖŞÜ_][\wçğıöşüÇĞİÖŞÜ]*)*(\[[^\]]+\])?\s*(\+=|-=|\*=|\/=|%=|=)\s*.+/.test(trimmed)) {
    return true;
  }

  return false;
}

/**
 * Detects HTML or CSS code lines (excluding Roman numeral list items like "I. <form>").
 */
function detectWebCodeKind(line) {
  const trimmed = line.trim();
  if (!trimmed) return null;
  if (/^(?:I|II|III|IV|V)\.\s+/.test(trimmed)) return null;

  // HTML tag line: <ol>, <li>A</li>, </ol>, <div class="..."> (must end with '>', never a prose sentence)
  if (/^<\/?[a-zA-Z][a-zA-Z0-9-]*(\s[^>]*)?\/?>(?:[^?]*<\/[a-zA-Z][a-zA-Z0-9-]*>)?\s*$/.test(trimmed)) {
    return 'html';
  }

  // CSS block delimiters & rules: "p {", "}", "color: red;"
  if (/^[a-zA-Z0-9_.*#:\-\s,>+~\[\]="']+\{\s*$/.test(trimmed)) {
    return 'css';
  }
  if (trimmed === '}') {
    return 'css';
  }
  if (/^[a-z-]+\s*:\s*[^;]+;\s*$/i.test(trimmed)) {
    return 'css';
  }

  return null;
}

/**
 * Detects C# code lines (for Veri Yapıları and similar C# courses).
 */
function isCSharpCodeLine(line) {
  const trimmed = line.trim();
  if (!trimmed) return false;
  if (/^(?:I|II|III|IV|V)\.\s+/.test(trimmed)) return null;

  if (/^(using\s+[A-Za-z0-9_.]+;|public\s+class\b|class\s+\w+|public\s+static\b|private\s+|protected\s+|try\s*$|catch\s*\(|foreach\s*\(|for\s*\(|Console\.Write|var\s+\w+\s*=|new\s+[A-Za-z0-9_<>,\s\[\]]+\(|Queue\s+\w+\s*=|Stack\s+\w+\s*=|int\s*\[|string\s*\[|String\s*\[)/.test(trimmed)) {
    return true;
  }
  if (/^[\{\}];?$/.test(trimmed)) return true;
  if (/^[a-zA-Z_]\w*\.[A-Za-z_]\w*\s*\(.*\)\s*;$/.test(trimmed)) return true;
  return false;
}

/**
 * Extracts a structured diagram descriptor from a bracketed diagram line if present.
 */
function parseDiagramLine(line) {
  const trimmed = line.trim();
  const match = trimmed.match(/^\[(Akış\s+Diyagramı|Venn\s+Şeması|Diyagram|Şema)\s*:\s*(.+)\]$/i);
  if (!match) return null;

  const kind = match[1].toLocaleLowerCase('tr-TR');
  const desc = match[2].trim();

  if (kind.includes('akış') && /x\s*>\s*y/i.test(desc)) {
    return { type: 'flowchart-xy', title: 'Akış Diyagramı', raw: desc };
  }
  if (kind.includes('venn') && /yalnızca\s+B/i.test(desc)) {
    return { type: 'venn-b-minus-a', title: 'Venn Şeması', raw: desc };
  }
  return { type: 'generic', title: match[1], raw: desc };
}

/**
 * Splits a question stem into prose (questionText), optional codeBlock, and optional diagram.
 * Supports fenced ```lang ... ``` blocks as well as unfenced Python, HTML, CSS, and C# blocks.
 */
function splitStemAndCode(stemLines) {
  let diagram = null;
  const filteredStemLines = [];
  for (const rawLine of stemLines) {
    const parsedDiag = parseDiagramLine(rawLine);
    if (parsedDiag && !diagram) {
      diagram = parsedDiag;
    } else {
      filteredStemLines.push(rawLine);
    }
  }

  const joined = filteredStemLines.join('\n').trim();

  // Case 1: Explicit fenced code block ```python ... ``` or ``` ... ```
  const fenceRegex = /```([a-zA-Z0-9_-]*)\r?\n([\s\S]*?)```/;
  const fenceMatch = joined.match(fenceRegex);
  if (fenceMatch) {
    const codeLanguage = (fenceMatch[1] || 'python').toLowerCase();
    const codeBlock = fenceMatch[2].replace(/\s+$/, '');
    const questionText = joined
      .replace(fenceRegex, '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
      .join('\n');
    return { questionText, codeBlock, codeLanguage, diagram };
  }

  // Detect if this stem contains a C# block
  const hasCSharpSignal = filteredStemLines.some((l) => isCSharpCodeLine(l));

  // Case 2: Unfenced C# / HTML / CSS / Python code lines mixed with question prose
  const codeLines = [];
  const textLines = [];
  const detectedLangs = new Set();

  for (const rawLine of filteredStemLines) {
    if (!rawLine.trim()) continue;
    if (hasCSharpSignal && (isCSharpCodeLine(rawLine) || /^\s{2,}|\t/.test(rawLine))) {
      codeLines.push(rawLine.replace(/\s+$/, ''));
      detectedLangs.add('csharp');
      continue;
    }
    const webKind = detectWebCodeKind(rawLine);
    if (webKind) {
      codeLines.push(rawLine.replace(/\s+$/, ''));
      detectedLangs.add(webKind);
    } else if (isPythonCodeLine(rawLine)) {
      codeLines.push(rawLine.replace(/\s+$/, ''));
      detectedLangs.add('python');
    } else {
      textLines.push(rawLine.trim());
    }
  }

  if (codeLines.length > 0) {
    // Normalize minimal common indentation
    const minIndent = Math.min(
      ...codeLines.filter((l) => l.trim()).map((l) => l.match(/^\s*/)[0].length)
    );
    const normalizedCode = codeLines.map((l) => l.slice(minIndent)).join('\n');
    const codeLanguage = detectedLangs.has('csharp')
      ? 'csharp'
      : detectedLangs.has('css')
        ? 'css'
        : detectedLangs.has('html')
          ? 'html'
          : 'python';
    return {
      questionText: textLines.join('\n'),
      codeBlock: normalizedCode,
      codeLanguage,
      diagram,
    };
  }

  return {
    questionText: textLines.join('\n'),
    codeBlock: null,
    codeLanguage: null,
    diagram,
  };
}

/**
 * Builds a canonical deduplication key from course + questionText + codeBlock + diagram + correctAnswerText.
 * Including correctAnswerText ensures questions with identical stems but different answer variants
 * (e.g. VirtualBox vs VMware vs KVM) are never merged incorrectly.
 */
function buildDedupKey(course, questionText, codeBlock, diagram, correctAnswerText) {
  const norm = (str) =>
    (str || '')
      .replace(/[“”]/g, '"')
      .replace(/[‘’]/g, "'")
      .replace(/\s+/g, ' ')
      .replace(/\s+([?!.,;:])/g, '$1')
      .trim()
      .toLocaleLowerCase('tr-TR');

  return `${norm(course)}||${norm(questionText)}||${norm(codeBlock)}||${norm(diagram?.raw)}||${norm(correctAnswerText)}`;
}

/**
 * Parses a single .txt question bank file into raw question objects.
 */
function parseTxtFile(filePath) {
  const raw = fs.readFileSync(filePath, 'utf8');
  const lines = raw.split(/\r?\n/);

  let currentCourse = extractCourseFromBanner(raw, filePath);
  let currentSection = 'Genel';

  const rawQuestions = [];
  let i = 0;

  while (i < lines.length) {
    const trimmed = lines[i].trim();

    // Format A: === DERS: ... | BÖLÜM: ... ===
    const dersBolumMatch = trimmed.match(/^=+\s*DERS:\s*(.+?)\s*\|\s*BÖLÜM:\s*(.+?)\s*=+$/i);
    if (dersBolumMatch) {
      currentCourse = dersBolumMatch[1].trim();
      currentSection = normalizeSectionName(dersBolumMatch[2].trim());
      i++;
      continue;
    }

    // Format B: BÖLÜM X: ...
    if (/^BÖLÜM\s*\d+\s*:/i.test(trimmed)) {
      currentSection = normalizeSectionName(trimmed);
      i++;
      continue;
    }

    // Question start: Soru X:
    const qStartMatch = trimmed.match(/^Soru\s+(\d+)\s*:\s*(.*)$/i);
    if (qStartMatch) {
      const questionNumber = Number(qStartMatch[1]);
      const stemLines = [];
      if (qStartMatch[2].trim()) {
        stemLines.push(qStartMatch[2]);
      }

      i++;
      const options = {};
      let correctAnswer = '';
      let explanationLines = [];
      let inOptions = false;
      let inExplanation = false;
      let lastOptionKey = null;

      while (i < lines.length) {
        const line = lines[i];
        const t = line.trim();

        // Stop if next question or next section header starts
        if (
          /^Soru\s+\d+\s*:/i.test(t) ||
          /^BÖLÜM\s*\d+\s*:/i.test(t) ||
          /^=+\s*DERS:/i.test(t) ||
          /^-{10,}$/.test(t) ||
          /^={10,}$/.test(t)
        ) {
          break;
        }

        const optMatch = t.match(/^([A-E])(?:\)\s*|\.\s+)(.*)$/);
        const ansMatch = t.match(/^Doğru\s+Cevap\s*:\s*([A-E])/i);
        const expMatch = t.match(/^(?:Kısa\s+Anlatım|Detaylı\s+Anlatım(?:\s+ve\s+Diğer\s+Şıklar)?|Açıklama)\s*:\s*(.*)$/i);

        if (ansMatch) {
          correctAnswer = ansMatch[1].toUpperCase();
          inOptions = false;
          inExplanation = false;
          lastOptionKey = null;
        } else if (expMatch) {
          inExplanation = true;
          inOptions = false;
          lastOptionKey = null;
          if (expMatch[1].trim()) {
            explanationLines.push(expMatch[1].trim());
          }
        } else if (inExplanation) {
          if (t) explanationLines.push(t);
        } else if (optMatch) {
          inOptions = true;
          lastOptionKey = optMatch[1].toUpperCase();
          options[lastOptionKey] = optMatch[2].trim();
        } else if (inOptions && lastOptionKey && t) {
          // Multi-line option continuation (preserve leading indentation for HTML/CSS blocks)
          options[lastOptionKey] += '\n' + line.replace(/\s+$/, '');
        } else if (!inOptions) {
          stemLines.push(line);
        }

        i++;
      }

      const explanation = explanationLines.join('\n');
      const { questionText, codeBlock, codeLanguage, diagram } = splitStemAndCode(stemLines);
      rawQuestions.push({
        course: currentCourse,
        section: currentSection,
        questionNumber,
        questionText,
        codeBlock,
        codeLanguage,
        diagram,
        options,
        correctAnswer,
        explanation,
        sourceFile: path.relative(ROOT_DIR, filePath).replace(/\\/g, '/'),
      });
      continue;
    }

    i++;
  }

  return rawQuestions;
}

/**
 * Finds all question bank .txt files in the workspace (or uses CLI args).
 */
function findInputFiles() {
  const args = process.argv.slice(2);
  if (args.length > 0) {
    return args.map((p) => path.resolve(ROOT_DIR, p));
  }

  const found = [];
  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile() && /\.txt$/i.test(entry.name)) {
        found.push(full);
      }
    }
  }
  walk(ROOT_DIR);
  // Preserve stable course ordering so existing localStorage question IDs never shift
  const priority = ['programlama_2', 'web_aray', 'veri_yap', 'mobil_uygulama', 'unix_sistem'];
  const getRank = (p) => {
    const base = path.basename(p).toLocaleLowerCase('tr-TR');
    const idx = priority.findIndex((prefix) => base.startsWith(prefix));
    return idx === -1 ? 999 : idx;
  };
  found.sort((a, b) => {
    const ra = getRank(a);
    const rb = getRank(b);
    if (ra !== rb) return ra - rb;
    return a.localeCompare(b, 'tr-TR');
  });
  return found;
}

function main() {
  const inputFiles = findInputFiles();
  if (inputFiles.length === 0) {
    console.error('Hiç .txt soru dosyası bulunamadı.');
    process.exit(1);
  }

  const allRaw = [];
  for (const file of inputFiles) {
    const parsed = parseTxtFile(file);
    console.log(`[OK] ${path.relative(ROOT_DIR, file)} -> ${parsed.length} ham soru okundu.`);
    allRaw.push(...parsed);
  }

  // Deduplicate while preserving section tags
  const uniqueMap = new Map();
  const duplicateLog = [];

  for (const q of allRaw) {
    const correctAnswerText = q.options && q.correctAnswer ? q.options[q.correctAnswer] : '';
    const key = buildDedupKey(q.course, q.questionText, q.codeBlock, q.diagram, correctAnswerText);
    if (!uniqueMap.has(key)) {
      uniqueMap.set(key, {
        ...q,
        sections: [q.section],
        occurrences: 1,
      });
    } else {
      const existing = uniqueMap.get(key);
      existing.occurrences += 1;
      if (!existing.sections.includes(q.section)) {
        existing.sections.push(q.section);
      }
      // Prefer version with more options (e.g. 5 options over 4)
      if (Object.keys(q.options || {}).length > Object.keys(existing.options || {}).length) {
        existing.options = q.options;
        existing.correctAnswer = q.correctAnswer;
      }
      // Prefer longer/more informative explanation if existing was empty
      if (!existing.explanation && q.explanation) {
        existing.explanation = q.explanation;
      }
      duplicateLog.push({
        section: q.section,
        questionNumber: q.questionNumber,
        firstSection: existing.section,
        firstNumber: existing.questionNumber,
        preview: q.questionText.slice(0, 70),
      });
    }
  }

  const questions = Array.from(uniqueMap.values()).map((q, idx) => ({
    id: `q-${String(idx + 1).padStart(3, '0')}`,
    course: q.course,
    section: q.section,
    sections: q.sections,
    occurrences: q.occurrences,
    questionText: q.questionText,
    codeBlock: q.codeBlock,
    codeLanguage: q.codeLanguage,
    diagram: q.diagram || null,
    options: q.options,
    correctAnswer: q.correctAnswer,
    explanation: q.explanation,
  }));

  // Collect metadata (courses, per-course stats & sections in appearance order)
  const courses = [...new Set(questions.map((q) => q.course))];
  const sections = [];
  for (const q of allRaw) {
    if (!sections.includes(q.section)) sections.push(q.section);
  }

  const courseStats = {};
  for (const course of courses) {
    const rawCount = allRaw.filter((q) => q.course === course).length;
    const uniqueCount = questions.filter((q) => q.course === course).length;
    const courseSections = [];
    for (const q of allRaw) {
      if (q.course === course && !courseSections.includes(q.section)) {
        courseSections.push(q.section);
      }
    }
    courseStats[course] = {
      totalRawQuestions: rawCount,
      uniqueQuestions: uniqueCount,
      duplicatesRemoved: rawCount - uniqueCount,
      sections: courseSections,
    };
  }

  const output = {
    meta: {
      generatedAt: new Date().toISOString(),
      totalRawQuestions: allRaw.length,
      uniqueQuestions: questions.length,
      duplicatesRemoved: allRaw.length - questions.length,
      courses,
      sections,
      courseStats,
    },
    questions,
  };

  const jsonPath = path.join(ROOT_DIR, 'questions.json');
  fs.writeFileSync(jsonPath, JSON.stringify(output, null, 2), 'utf8');

  // Also emit a client-side JS bundle fallback so index.html works seamlessly even via file://
  const jsFallbackPath = path.join(ROOT_DIR, 'questions-data.js');
  fs.writeFileSync(
    jsFallbackPath,
    `window.__QUESTIONS_DATA__ = ${JSON.stringify(output)};\n`,
    'utf8'
  );

  // Validation checks
  const invalid = questions.filter(
    (q) =>
      !q.questionText ||
      Object.keys(q.options).length < 4 ||
      !q.correctAnswer ||
      !q.options[q.correctAnswer]
  );

  console.log('\n=== AYRIŞTIRMA ÖZETİ ===');
  console.log(`Toplam ham soru     : ${allRaw.length}`);
  console.log(`Tekilleştirilen     : ${allRaw.length - questions.length}`);
  console.log(`Benzersiz soru      : ${questions.length}`);
  console.log(`Kod bloklu soru     : ${questions.filter((q) => q.codeBlock).length}`);
  console.log(`Bölümler            : ${sections.join(', ')}`);
  console.log(`Eksik/hatalı soru   : ${invalid.length}`);
  if (invalid.length > 0) {
    console.warn('Hatalı sorular:', invalid);
  }
  console.log(`Çıktı yazıldı       : ${jsonPath}`);
}

main();
