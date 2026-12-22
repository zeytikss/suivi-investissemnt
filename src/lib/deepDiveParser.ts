export interface ParsedDeepDiveSection {
  number: number | null;
  title: string;
  body: string;
}

export interface ParsedVariantPerception {
  consensusPriced: string;
  nonConsensusDriver: string;
  verifiableProof: string;
  catalystPath: string;
}

export interface AuditBadgeCounts {
  verified: number;
  estimated: number;
  missing: number;
  total: number;
}

export type DeepDiveChapterKey =
  | 'overview'
  | 'segments'
  | 'governance'
  | 'moat'
  | 'keyInsight'
  | 'risks'
  | 'growthFinancials'
  | 'thesis'
  | 'valuation';

export interface ParsedDeepDiveReport {
  hasContent: boolean;
  sections: ParsedDeepDiveSection[];
  sectionByNum: Record<number, ParsedDeepDiveSection | undefined>;
  chapters: Record<DeepDiveChapterKey, string>;
  companyIntro: string;
  centralThesis: string;
  variant: ParsedVariantPerception;
  decisionLine: string;
  auditCounts: AuditBadgeCounts;
  missingItems: string[];
  archiveSummary: string;
}

function cleanLinePrefix(text: string): string {
  return text
    .replace(/^[\s\-*•]+/, '')
    .replace(/^\*\*[^*]+\*\*\s*:?\s*/, '')
    .trim();
}

function extractFieldAfterLabel(text: string, patterns: RegExp[]): string {
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    for (const pat of patterns) {
      const m = line.match(pat);
      if (m) {
        const inline = (m[1] || '').replace(/^\*\*|\*\*$/g, '').trim();
        if (inline.length >= 18) return inline;
        const collected: string[] = [];
        if (inline) collected.push(inline);
        for (let j = i + 1; j < Math.min(lines.length, i + 4); j++) {
          const next = lines[j].trim();
          if (!next) {
            if (collected.length > 0) break;
            continue;
          }
          if (/^(#{1,4}\s|\*\*[^*]{3,40}\*\*\s*:|[-*]\s+\*\*[^*]{3,40}\*\*\s*:)/.test(next)) break;
          collected.push(next.replace(/^[\s\-*•]+/, '').trim());
        }
        return collected.join(' ').trim();
      }
    }
  }
  return '';
}

function firstReadableParagraph(text: string): string {
  const blocks = text.split(/\n{2,}/);
  for (const b of blocks) {
    const trimmed = b.trim();
    if (!trimmed) continue;
    if (/^(#{1,4}\s|\||[-*]\s+\*\*|>\s)/.test(trimmed)) continue;
    const flat = trimmed
      .replace(/^[\s\-*•]+/, '')
      .replace(/\*\*([^*]+)\*\*/g, '$1')
      .replace(/\[\s*(?:V[EÉ]RIFI[EÉ]|ESTIM[EÉ]|MANQUANT)\s*\]/gi, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (flat.length >= 40) return flat.slice(0, 420);
  }
  return '';
}

function appendChapter(
  map: Record<DeepDiveChapterKey, string>,
  key: DeepDiveChapterKey,
  body: string
) {
  const clean = body.trim();
  if (!clean) return;
  map[key] = map[key] ? `${map[key]}\n\n${clean}` : clean;
}

export function parseDeepDiveReport(reportMd: string): ParsedDeepDiveReport {
  const emptyChapters: Record<DeepDiveChapterKey, string> = {
    overview: '',
    segments: '',
    governance: '',
    moat: '',
    keyInsight: '',
    risks: '',
    growthFinancials: '',
    thesis: '',
    valuation: '',
  };

  const raw = (reportMd || '').trim();
  if (!raw || raw.length < 40) {
    return {
      hasContent: false,
      sections: [],
      sectionByNum: {},
      chapters: emptyChapters,
      companyIntro: '',
      centralThesis: '',
      variant: {
        consensusPriced: '',
        nonConsensusDriver: '',
        verifiableProof: '',
        catalystPath: '',
      },
      decisionLine: '',
      auditCounts: { verified: 0, estimated: 0, missing: 0, total: 0 },
      missingItems: [],
      archiveSummary: '',
    };
  }

  const verified = (raw.match(/\[\s*V[EÉ]RIFI[EÉ]\s*\]/gi) || []).length;
  const estimated = (raw.match(/\[\s*ESTIM[EÉ]\s*\]/gi) || []).length;
  const missing = (raw.match(/\[\s*MANQUANT\s*\]/gi) || []).length;

  const lines = raw.split('\n');
  const sections: ParsedDeepDiveSection[] = [];
  let current: ParsedDeepDiveSection | null = null;
  let preamble: string[] = [];

  for (const line of lines) {
    const h1 = line.match(/^#\s+(.+)$/);
    if (h1) {
      if (current) {
        current.body = current.body.trim();
        sections.push(current);
      } else if (preamble.join('\n').trim().length > 0) {
        sections.push({ number: null, title: 'Introduction', body: preamble.join('\n').trim() });
        preamble = [];
      }
      const rawTitle = h1[1].trim();
      const numMatch = rawTitle.match(/^(\d{1,2})[\s.)\-–:]+(.+)$/);
      current = {
        number: numMatch ? Number(numMatch[1]) : null,
        title: numMatch ? numMatch[2].trim() : rawTitle,
        body: '',
      };
      continue;
    }
    if (current) {
      current.body += `${line}\n`;
    } else {
      preamble.push(line);
    }
  }
  if (current) {
    current.body = current.body.trim();
    sections.push(current);
  } else if (preamble.join('\n').trim().length > 0) {
    sections.push({ number: null, title: 'Rapport', body: preamble.join('\n').trim() });
  }

  const sectionByNum: Record<number, ParsedDeepDiveSection | undefined> = {};
  const chapters: Record<DeepDiveChapterKey, string> = { ...emptyChapters };

  const isLegacy6 =
    sections.length > 0 &&
    sections.every((s) => s.number === null || s.number <= 6) &&
    sections.some((s) => /business model\s*&\s*segments|moat,\s*risques/i.test(s.title));

  for (const s of sections) {
    if (s.number !== null && s.number >= 1 && s.number <= 10 && !sectionByNum[s.number]) {
      sectionByNum[s.number] = s;
    }
    const t = s.title.toLowerCase();

    if (isLegacy6) {
      if (/business model|segments|pr[ée]sentation|identit[ée]/.test(t)) {
        appendChapter(chapters, 'overview', s.body);
      } else if (/direction|actionnariat|gouvernance|dirigeant/.test(t)) {
        appendChapter(chapters, 'governance', s.body);
      } else if (/moat|risques|croissance/.test(t)) {
        appendChapter(chapters, 'moat', s.body);
      } else if (/chiffres|comptable|audit|forensic|allocation|dividendes/.test(t)) {
        appendChapter(chapters, 'growthFinancials', s.body);
      } else if (/valorisation|multiples|juste prix|dcf/.test(t)) {
        appendChapter(chapters, 'valuation', s.body);
      } else {
        appendChapter(chapters, 'thesis', s.body);
      }
      continue;
    }

    // Routage sémantique fidèle aux 9 sections (compatible aussi avec l'ancien ordre 01–09)
    if (/en bref|ce que fait|pr[ée]sentation|business model|identit[ée]|introduction/.test(t)) {
      appendChapter(chapters, 'overview', s.body);
    } else if (/division|segments|pourquoi ce secteur/.test(t)) {
      appendChapter(chapters, 'segments', s.body);
    } else if (/direction|actionnariat|gouvernance|cr[ée]dibilit[ée]|dirigeant/.test(t)) {
      appendChapter(chapters, 'governance', s.body);
    } else if (/point qui change tout|pi[èe]ge|avantage cach[ée]|subtilit[ée]/.test(t)) {
      appendChapter(chapters, 'keyInsight', s.body);
    } else if (/risques concrets|stress[- ]tests|baisses/.test(t)) {
      appendChapter(chapters, 'risks', s.body);
    } else if (/avantages concurrentiels|moat|concurrence/.test(t)) {
      appendChapter(chapters, 'moat', s.body);
    } else if (/potentiel de croissance|chiffres cl[ée]s|dividendes|audit comptable|allocation/.test(t)) {
      appendChapter(chapters, 'growthFinancials', s.body);
    } else if (/ma th[èe]se|conclusion|changer d'avis|verdict|kill switch/.test(t)) {
      appendChapter(chapters, 'thesis', s.body);
    } else if (/valorisation|multiples|juste prix|comparables|reverse/.test(t)) {
      appendChapter(chapters, 'valuation', s.body);
    } else if (s.number === 1) {
      appendChapter(chapters, 'overview', s.body);
    } else if (s.number === 2) {
      appendChapter(chapters, 'segments', s.body);
    } else if (s.number === 3) {
      appendChapter(chapters, 'governance', s.body);
    } else if (s.number === 4) {
      appendChapter(chapters, 'moat', s.body);
    } else if (s.number === 5) {
      appendChapter(chapters, 'keyInsight', s.body);
    } else if (s.number === 6) {
      appendChapter(chapters, 'risks', s.body);
    } else if (s.number === 7) {
      appendChapter(chapters, 'growthFinancials', s.body);
    } else if (s.number === 8) {
      appendChapter(chapters, 'thesis', s.body);
    } else if (s.number && s.number >= 9) {
      appendChapter(chapters, 'valuation', s.body);
    }
  }

  const thesisSource = chapters.thesis || sectionByNum[8]?.body || sectionByNum[7]?.body || raw;
  const companyIntro = firstReadableParagraph(
    chapters.overview || chapters.segments || sectionByNum[1]?.body || ''
  );

  const centralThesis = extractFieldAfterLabel(thesisSource, [
    /^[\s\-*]*\*{0,2}Th[èe]se(?: en 3 phrases)?[^:]*:\*{0,2}\s*(.*)$/i,
    /^[\s\-*]*\*{0,2}Verdict central[^:]*:\*{0,2}\s*(.*)$/i,
    /^[\s\-*]*\*{0,2}Synth[èe]se[^:]*:\*{0,2}\s*(.*)$/i,
  ]);

  const variant: ParsedVariantPerception = {
    consensusPriced: extractFieldAfterLabel(thesisSource, [
      /^[\s\-*]*\*{0,2}Consensus pric[ée][^:]*:\*{0,2}\s*(.*)$/i,
    ]),
    nonConsensusDriver: extractFieldAfterLabel(thesisSource, [
      /^[\s\-*]*\*{0,2}Driver(?: op[ée]rationnel)? non[- ]consensus[^:]*:\*{0,2}\s*(.*)$/i,
    ]),
    verifiableProof: extractFieldAfterLabel(thesisSource, [
      /^[\s\-*]*\*{0,2}Preuve v[ée]rifiable[^:]*:\*{0,2}\s*(.*)$/i,
    ]),
    catalystPath: extractFieldAfterLabel(thesisSource, [
      /^[\s\-*]*\*{0,2}(?:Catalyseur|Ce qui ferait bouger)[^:]*:\*{0,2}\s*(.*)$/i,
    ]),
  };

  const decisionLine = extractFieldAfterLabel(thesisSource, [
    /^[\s\-*]*\*{0,2}D[ée]cision provisoire[^:]*:\*{0,2}\s*(.*)$/i,
    /^[\s\-*]*\*{0,2}D[ée]cision[^:]*:\*{0,2}\s*(.*)$/i,
  ]);

  const missingItems: string[] = [];
  for (const line of lines) {
    if (/\[\s*MANQUANT\s*\]/i.test(line)) {
      const cleaned = cleanLinePrefix(line).replace(/\[\s*MANQUANT\s*\]/gi, '').trim();
      if (cleaned.length >= 8 && cleaned.length <= 220 && !missingItems.includes(cleaned)) {
        missingItems.push(cleaned);
      }
      if (missingItems.length >= 8) break;
    }
  }

  return {
    hasContent: true,
    sections,
    sectionByNum,
    chapters,
    companyIntro,
    centralThesis,
    variant,
    decisionLine,
    auditCounts: {
      verified,
      estimated,
      missing,
      total: verified + estimated + missing,
    },
    missingItems,
    archiveSummary: chapters.thesis || sectionByNum[8]?.body || '',
  };
}
