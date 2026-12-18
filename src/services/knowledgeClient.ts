import {
  AspectRatio,
  KnowledgeReference,
  ResearchObservation,
  VerifiedConsensusFact,
} from '../types/studio';

export interface KnowledgeBrief {
  query: string;
  englishQuery?: string;
  summary: string;
  keyFacts: string[];
  relatedTopics: string[];
  references: KnowledgeReference[];
  observation?: ResearchObservation;
}

export interface AccurateMediaItem {
  id: string;
  title: string;
  mediaType: 'video' | 'image';
  url: string;
  previewUrl: string;
  source: string;
  sourcePageUrl: string;
  width?: number;
  height?: number;
  score: number;
}

function cleanText(raw: string): string {
  return raw
    .replace(/\[[0-9]+\]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function splitSentences(text: string): string[] {
  return cleanText(text)
    .split(/(?<=[.!?])\s+(?=[A-Z0-9"“])/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 24 && s.length <= 260);
}

function normalizeQuery(topic: string): string {
  return topic
    .replace(
      /^(cara kerja|cara|bagaimana|kenapa|mengapa|apa itu|sejarah|fakta|rahasia|penjelasan|tips|analisis|panduan|[0-9]+\s+)\s*/i,
      ''
    )
    .replace(/\s+(dan\s+kenapa.*|yang\s+bikin.*|bekerja.*|berfungsi.*|secara\s+lengkap.*|untuk\s+pemula.*)$/i, '')
    .replace(/[?!.]+$/g, '')
    .trim();
}

function extractVisualKeywords(topic: string): string[] {
  const stopWords = new Set([
    'yang', 'dan', 'di', 'ke', 'dari', 'untuk', 'dengan', 'cara', 'kerja', 'bagaimana',
    'kenapa', 'mengapa', 'apa', 'itu', 'bisa', 'dalam', 'bikin', 'kecil', 'diam',
    'the', 'and', 'for', 'with', 'how', 'why', 'what', 'about', 'that', 'this',
  ]);
  const tokens = topic
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 4 && !stopWords.has(w));
  return Array.from(new Set(tokens)).slice(0, 4);
}

async function fetchJsonWithTimeout(url: string, timeoutMs = 5500): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function queryWikipedia(lang: 'id' | 'en', query: string): Promise<{
  facts: string[];
  summary: string;
  references: KnowledgeReference[];
}> {
  const searchUrl = `https://${lang}.wikipedia.org/w/api.php?action=query&list=search&srlimit=3&srsearch=${encodeURIComponent(
    query
  )}&format=json&origin=*`;
  const searchData = (await fetchJsonWithTimeout(searchUrl)) as {
    query?: { search?: Array<{ title?: string; snippet?: string }> };
  } | null;

  const hits = searchData?.query?.search ?? [];
  if (hits.length === 0) {
    return { facts: [], summary: '', references: [] };
  }

  const topTitles = hits
    .slice(0, 2)
    .map((h) => h.title)
    .filter((t): t is string => Boolean(t));

  const extractUrl = `https://${lang}.wikipedia.org/w/api.php?action=query&prop=extracts&exintro=true&explaintext=true&exsentences=8&titles=${encodeURIComponent(
    topTitles.join('|')
  )}&format=json&origin=*`;
  const extractData = (await fetchJsonWithTimeout(extractUrl)) as {
    query?: { pages?: Record<string, { title?: string; extract?: string; fullurl?: string }> };
  } | null;

  const pages = Object.values(extractData?.query?.pages ?? {});
  const facts: string[] = [];
  const references: KnowledgeReference[] = [];
  let summary = '';

  for (const page of pages) {
    const title = page.title?.trim();
    const extract = cleanText(page.extract || '');
    if (!title || !extract) continue;

    if (!summary) {
      summary = extract.slice(0, 520);
    }

    const sentences = splitSentences(extract);
    for (const s of sentences) {
      if (!facts.includes(s)) facts.push(s);
    }

    references.push({
      title,
      url: `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(title.replace(/\s+/g, '_'))}`,
      source: lang === 'id' ? 'Wikipedia ID' : 'Wikipedia EN',
      engine: lang === 'id' ? 'Wikipedia ID' : 'Wikipedia EN',
      domain: `${lang}.wikipedia.org`,
      snippet: sentences[0] || extract.slice(0, 160),
    });
  }

  return { facts: facts.slice(0, 8), summary, references };
}

async function queryWikidataBrowser(query: string): Promise<{
  facts: string[];
  references: KnowledgeReference[];
}> {
  const url = `https://www.wikidata.org/w/api.php?action=wbsearchentities&search=${encodeURIComponent(
    query
  )}&language=en&limit=3&format=json&origin=*`;
  const data = (await fetchJsonWithTimeout(url, 4500)) as {
    search?: Array<{ id?: string; label?: string; description?: string; concepturi?: string }>;
  } | null;
  const facts: string[] = [];
  const references: KnowledgeReference[] = [];
  for (const item of data?.search || []) {
    if (!item.id || !item.label) continue;
    const desc = cleanText(item.description || '');
    if (desc.length >= 16) {
      facts.push(`${item.label}: ${desc}.`);
    }
    references.push({
      title: item.label,
      url: item.concepturi || `https://www.wikidata.org/wiki/${encodeURIComponent(item.id)}`,
      source: 'Wikidata Knowledge Graph',
      engine: 'Wikidata',
      domain: 'wikidata.org',
      snippet: desc || undefined,
    });
  }
  return { facts, references };
}

async function queryOpenAlexBrowser(query: string): Promise<{
  facts: string[];
  references: KnowledgeReference[];
}> {
  const url = `https://api.openalex.org/works?search=${encodeURIComponent(query)}&sort=cited_by_count:desc&per-page=3`;
  const data = (await fetchJsonWithTimeout(url, 5000)) as {
    results?: Array<{
      title?: string;
      doi?: string;
      id?: string;
      publication_year?: number;
      cited_by_count?: number;
      primary_location?: { source?: { display_name?: string } };
    }>;
  } | null;
  const facts: string[] = [];
  const references: KnowledgeReference[] = [];
  for (const w of data?.results || []) {
    const link = w.doi || w.id;
    if (!w.title || !link) continue;
    const cites = typeof w.cited_by_count === 'number' ? w.cited_by_count : undefined;
    const yr = w.publication_year ? ` (${w.publication_year})` : '';
    const journal = w.primary_location?.source?.display_name;
    let domain = 'openalex.org';
    try {
      domain = new URL(link).hostname.replace(/^www\./, '');
    } catch {
      // Keep default domain
    }
    references.push({
      title: `${w.title}${yr}`.slice(0, 160),
      url: link,
      source: 'OpenAlex Academic',
      engine: 'OpenAlex',
      domain,
      citationCount: cites,
      publishedAt: w.publication_year ? String(w.publication_year) : undefined,
      snippet: [journal, cites ? `${cites.toLocaleString('en-US')} sitasi` : ''].filter(Boolean).join(' · ') || undefined,
    });
    if (cites && cites >= 10) {
      facts.push(`Riset "${w.title.slice(0, 110)}"${yr} dikutip ${cites.toLocaleString('en-US')} kali.`);
    }
  }
  return { facts, references };
}

async function queryDuckDuckGo(query: string): Promise<{
  facts: string[];
  related: string[];
  reference?: KnowledgeReference;
}> {
  const url = `https://api.duckduckgo.com/?q=${encodeURIComponent(
    query
  )}&format=json&no_html=1&skip_disambig=1`;
  const data = (await fetchJsonWithTimeout(url, 4500)) as {
    AbstractText?: string;
    AbstractURL?: string;
    Heading?: string;
    AbstractSource?: string;
    RelatedTopics?: Array<{ Text?: string; FirstURL?: string }>;
  } | null;

  if (!data) return { facts: [], related: [] };

  const facts: string[] = [];
  if (data.AbstractText) {
    facts.push(...splitSentences(data.AbstractText));
  }

  const related: string[] = [];
  for (const item of data.RelatedTopics ?? []) {
    if (item.Text && !item.Text.toLowerCase().includes('category')) {
      const cleaned = cleanText(item.Text);
      if (cleaned.length >= 25) related.push(cleaned);
    }
    if (related.length >= 4) break;
  }

  const reference =
    data.AbstractURL && data.Heading
      ? {
          title: data.Heading,
          url: data.AbstractURL,
          source: data.AbstractSource ? `DuckDuckGo · ${data.AbstractSource}` : 'DuckDuckGo Knowledge',
          engine: 'DuckDuckGo',
          domain: (() => {
            try {
              return new URL(data.AbstractURL).hostname.replace(/^www\./, '');
            } catch {
              return 'duckduckgo.com';
            }
          })(),
          snippet: facts[0] || cleanText(data.AbstractText || '').slice(0, 160),
        }
      : undefined;

  return { facts: facts.slice(0, 5), related, reference };
}

const CLIENT_STOPWORDS = new Set([
  'yang', 'dan', 'atau', 'dari', 'untuk', 'dengan', 'pada', 'dalam', 'secara', 'bisa', 'dapat',
  'cara', 'kerja', 'bagaimana', 'kenapa', 'mengapa', 'apa', 'itu', 'sejarah', 'fakta', 'rahasia',
  'penjelasan', 'lengkap', 'tips', 'analisis', 'panduan', 'tentang', 'karena', 'the', 'and', 'for',
  'with', 'how', 'why', 'what', 'about', 'that', 'this', 'history', 'facts', 'explained',
]);

function extractClientAnchorTokens(raw: string): string[] {
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const toks = cleaned
    .split(/[\s-]+/)
    .filter((w) => (w.length >= 3 || /^\d{3,4}$/.test(w)) && !CLIENT_STOPWORDS.has(w));
  if (toks.length > 0) return Array.from(new Set(toks)).slice(0, 8);
  return Array.from(new Set(cleaned.split(/[\s-]+/).filter((w) => w.length >= 3))).slice(0, 6);
}

function clientTokenJaccard(a: string, b: string): number {
  const setA = new Set(extractClientAnchorTokens(a));
  const setB = new Set(extractClientAnchorTokens(b));
  if (setA.size === 0 || setB.size === 0) return 0;
  let hits = 0;
  for (const t of setA) {
    if (setB.has(t)) hits += 1;
  }
  return hits / (setA.size + setB.size - hits);
}

function isClientEvidenceRelevant(anchors: string[], title: string, body: string): boolean {
  if (anchors.length === 0) return true;
  const combined = `${title} ${body}`.toLowerCase();
  const distinctHits = anchors.filter((a) => combined.includes(a)).length;
  if (anchors.length >= 2) {
    return distinctHits >= 2;
  }
  return distinctHits >= 1;
}

export async function researchTopicKnowledge(
  topic: string,
  language: string,
  geminiApiKey?: string,
  aiOptions?: {
    aiProvider?: string;
    openaiApiKey?: string;
    claudeApiKey?: string;
  }
): Promise<KnowledgeBrief> {
  const rawTopic = topic.trim();
  if (!rawTopic) {
    return { query: '', summary: '', keyFacts: [], relatedTopics: [], references: [] };
  }

  const normalized = normalizeQuery(rawTopic) || rawTopic;
  const isStaticHost =
    typeof window !== 'undefined' &&
    (window.location.hostname.endsWith('.github.io') || window.location.protocol === 'file:');

  if (!isStaticHost) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 14500);
      const res = await fetch('/api/search/multi', {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          ...(geminiApiKey?.trim() ? { 'X-Gemini-Api-Key': geminiApiKey.trim() } : {}),
          ...(aiOptions?.openaiApiKey?.trim() ? { 'X-Openai-Api-Key': aiOptions.openaiApiKey.trim() } : {}),
          ...(aiOptions?.claudeApiKey?.trim() ? { 'X-Claude-Api-Key': aiOptions.claudeApiKey.trim() } : {}),
        },
        body: JSON.stringify({
          query: normalized,
          originalTopic: rawTopic,
          language,
          aiProvider: aiOptions?.aiProvider || 'auto',
        }),
      });
      clearTimeout(timer);
      if (res.ok) {
        const data = (await res.json()) as {
          englishQuery?: string;
          summary?: string;
          keyFacts?: string[];
          verifiedFacts?: VerifiedConsensusFact[];
          corroboratedFactCount?: number;
          consensusModels?: string[];
          consensusStandardsPassed?: string[];
          relatedTopics?: string[];
          references?: KnowledgeReference[];
          enginesQueried?: string[];
          enginesResponded?: string[];
          uniqueDomains?: string[];
          academicCount?: number;
          newsCount?: number;
          aiConsensusProvider?: string;
          strictSyncScore?: number;
          tier1Count?: number;
          rejectedOffTopicCount?: number;
          anchorTerms?: string[];
          researchStandard?: string;
          researchedAt?: string;
        };
        if (Array.isArray(data.references) && (data.references.length > 0 || (data.keyFacts?.length ?? 0) > 0)) {
          return {
            query: rawTopic,
            englishQuery: data.englishQuery,
            summary: data.summary || '',
            keyFacts: data.keyFacts || [],
            relatedTopics: data.relatedTopics || [],
            references: data.references,
            observation: {
              enginesQueried: data.enginesQueried || [],
              enginesResponded: data.enginesResponded || [],
              uniqueDomains: data.uniqueDomains || [],
              academicCount: data.academicCount || 0,
              newsCount: data.newsCount || 0,
              keyFacts: data.keyFacts || [],
              verifiedFacts: Array.isArray(data.verifiedFacts) ? data.verifiedFacts : undefined,
              corroboratedFactCount:
                typeof data.corroboratedFactCount === 'number' ? data.corroboratedFactCount : undefined,
              consensusModels: Array.isArray(data.consensusModels) ? data.consensusModels : undefined,
              consensusStandardsPassed: Array.isArray(data.consensusStandardsPassed)
                ? data.consensusStandardsPassed
                : undefined,
              aiConsensusProvider: data.aiConsensusProvider,
              strictSyncScore: typeof data.strictSyncScore === 'number' ? data.strictSyncScore : undefined,
              tier1Count: typeof data.tier1Count === 'number' ? data.tier1Count : undefined,
              rejectedOffTopicCount:
                typeof data.rejectedOffTopicCount === 'number' ? data.rejectedOffTopicCount : undefined,
              anchorTerms: Array.isArray(data.anchorTerms) ? data.anchorTerms : undefined,
              researchStandard: data.researchStandard,
              researchedAt: data.researchedAt || new Date().toISOString(),
            },
          };
        }
      }
    } catch {
      // Fall back to direct multi-source browser consensus research below
    }
  }

  const queries = Array.from(new Set([rawTopic, normalized]));
  const primaryQuery = queries[0];
  const secondaryQuery = queries[1] || primaryQuery;
  const anchorTokens = extractClientAnchorTokens(`${rawTopic} ${normalized}`);

  const [wikiId, wikiEn, wikidata, openAlex, ddg] = await Promise.all([
    queryWikipedia('id', secondaryQuery),
    queryWikipedia('en', secondaryQuery),
    queryWikidataBrowser(secondaryQuery),
    queryOpenAlexBrowser(secondaryQuery),
    queryDuckDuckGo(secondaryQuery),
  ]);

  let rejectedOffTopicCount = 0;
  const preferEnglish = language === 'English';

  const taggedCandidates: Array<{
    text: string;
    engine: string;
    domain: string;
    tier: 'tier1' | 'tier2' | 'tier3';
  }> = [];

  const pushTagged = (
    list: string[],
    engine: string,
    domain: string,
    tier: 'tier1' | 'tier2' | 'tier3',
    refTitle: string
  ) => {
    for (const f of list) {
      if (!isClientEvidenceRelevant(anchorTokens, refTitle, f)) {
        rejectedOffTopicCount += 1;
        continue;
      }
      taggedCandidates.push({ text: f, engine, domain, tier });
    }
  };

  if (preferEnglish) {
    pushTagged(wikiEn.facts, 'Wikipedia EN', 'en.wikipedia.org', 'tier1', wikiEn.references[0]?.title || primaryQuery);
    pushTagged(openAlex.facts, 'OpenAlex', 'openalex.org', 'tier1', openAlex.references[0]?.title || primaryQuery);
    pushTagged(ddg.facts, 'DuckDuckGo', 'duckduckgo.com', 'tier2', ddg.reference?.title || primaryQuery);
    pushTagged(wikidata.facts, 'Wikidata', 'wikidata.org', 'tier1', wikidata.references[0]?.title || primaryQuery);
    pushTagged(wikiId.facts, 'Wikipedia ID', 'id.wikipedia.org', 'tier1', wikiId.references[0]?.title || primaryQuery);
  } else {
    pushTagged(wikiId.facts, 'Wikipedia ID', 'id.wikipedia.org', 'tier1', wikiId.references[0]?.title || primaryQuery);
    pushTagged(wikiEn.facts, 'Wikipedia EN', 'en.wikipedia.org', 'tier1', wikiEn.references[0]?.title || primaryQuery);
    pushTagged(openAlex.facts, 'OpenAlex', 'openalex.org', 'tier1', openAlex.references[0]?.title || primaryQuery);
    pushTagged(wikidata.facts, 'Wikidata', 'wikidata.org', 'tier1', wikidata.references[0]?.title || primaryQuery);
    pushTagged(ddg.facts, 'DuckDuckGo', 'duckduckgo.com', 'tier2', ddg.reference?.title || primaryQuery);
  }

  const rawRefs: KnowledgeReference[] = [
    ...(preferEnglish ? wikiEn.references : wikiId.references),
    ...(preferEnglish ? wikiId.references : wikiEn.references),
    ...wikidata.references,
    ...openAlex.references,
    ...(ddg.reference ? [ddg.reference] : []),
  ];

  const references: KnowledgeReference[] = rawRefs
    .filter((ref) => {
      const ok = isClientEvidenceRelevant(anchorTokens, ref.title, ref.snippet || '');
      if (!ok) rejectedOffTopicCount += 1;
      return ok;
    })
    .map((ref, idx) => {
      const isTier1 = /(wikipedia\.org|wikidata\.org|openalex\.org|doi\.org)/i.test(ref.url);
      return {
        ...ref,
        authorityTier: isTier1 ? ('tier1' as const) : ('tier2' as const),
        isVerifiedConsensus: isTier1,
        citationLabel: `S${idx + 1}`,
      };
    })
    .slice(0, 8);

  const verifiedFacts: VerifiedConsensusFact[] = [];
  for (const cand of taggedCandidates) {
    if (verifiedFacts.some((vf) => vf.text === cand.text || clientTokenJaccard(vf.text, cand.text) >= 0.45)) {
      continue;
    }
    const corroboratedEngines = new Set<string>([cand.engine]);
    const matchingCitations: string[] = [];
    for (const ref of references) {
      if (clientTokenJaccard(cand.text, `${ref.title} ${ref.snippet || ''}`) >= 0.16) {
        if (ref.engine) corroboratedEngines.add(ref.engine);
        if (ref.citationLabel) matchingCitations.push(ref.citationLabel);
      }
    }
    verifiedFacts.push({
      text: cand.text,
      citationTags: Array.from(new Set(matchingCitations)).slice(0, 3),
      corroboratedBy: Array.from(corroboratedEngines).slice(0, 4),
      authorityTier: cand.tier,
      consensusLevel:
        corroboratedEngines.size >= 2
          ? 'high'
          : cand.tier === 'tier1'
            ? 'medium'
            : 'single',
    });
    if (verifiedFacts.length >= 8) break;
  }

  const orderedFacts = verifiedFacts.map((vf) => vf.text);

  const wikiIdSumOk = isClientEvidenceRelevant(
    anchorTokens,
    wikiId.references[0]?.title || '',
    wikiId.summary
  )
    ? wikiId.summary
    : '';
  const wikiEnSumOk = isClientEvidenceRelevant(
    anchorTokens,
    wikiEn.references[0]?.title || '',
    wikiEn.summary
  )
    ? wikiEn.summary
    : '';

  const summary =
    (preferEnglish ? wikiEnSumOk || wikiIdSumOk : wikiIdSumOk || wikiEnSumOk) ||
    orderedFacts.slice(0, 2).join(' ') ||
    '';

  const enginesResponded = Array.from(
    new Set(references.map((r) => r.engine || r.source).filter(Boolean))
  );
  const uniqueDomains = Array.from(
    new Set(
      references
        .map((r) => r.domain || '')
        .filter(Boolean)
    )
  );
  const tier1Count = references.filter((r) => r.authorityTier === 'tier1').length;
  const corroboratedFactCount = verifiedFacts.filter(
    (f) => f.consensusLevel === 'high' || f.corroboratedBy.length >= 2
  ).length;
  const combinedEvidence = `${summary} ${references.map((r) => `${r.title} ${r.snippet || ''}`).join(' ')}`.toLowerCase();
  const anchorHitCount = anchorTokens.filter((t) => combinedEvidence.includes(t)).length;
  const anchorRatio = anchorTokens.length ? anchorHitCount / anchorTokens.length : 1;

  const consensusStandardsPassed: string[] = [];
  if (tier1Count >= 1 && anchorRatio >= 0.45) {
    consensusStandardsPassed.push('Standar Gemini Grounding (Tier-1 + URL)');
  }
  if (uniqueDomains.length >= 2 && enginesResponded.length >= 2) {
    consensusStandardsPassed.push('Standar ChatGPT Search (Lintas Domain)');
  }
  if (verifiedFacts.some((f) => f.citationTags.length > 0) && corroboratedFactCount >= 1) {
    consensusStandardsPassed.push('Standar Claude Citations (Klaim Terindeks)');
  }

  const strictSyncScore = Math.min(
    100,
    Math.round(anchorRatio * 35) +
      Math.min(25, tier1Count * 6) +
      Math.min(25, corroboratedFactCount * 6 + verifiedFacts.length * 2) +
      consensusStandardsPassed.length * 5
  );

  return {
    query: primaryQuery,
    summary,
    keyFacts: orderedFacts,
    relatedTopics: ddg.related,
    references,
    observation: {
      enginesQueried: ['Wikipedia ID', 'Wikipedia EN', 'Wikidata', 'OpenAlex', 'DuckDuckGo'],
      enginesResponded,
      uniqueDomains,
      academicCount: openAlex.references.length,
      newsCount: 0,
      keyFacts: orderedFacts,
      verifiedFacts,
      corroboratedFactCount,
      consensusModels: ['Browser Multi-Source Consensus Verifier'],
      consensusStandardsPassed,
      strictSyncScore,
      tier1Count,
      rejectedOffTopicCount,
      anchorTerms: anchorTokens,
      researchStandard: `Konsensus Ketat (${consensusStandardsPassed.length}/3 Standar: Gemini · ChatGPT · Claude)`,
      researchedAt: new Date().toISOString(),
    },
  };
}

async function fetchImageAsDataUrl(imgUrl: string): Promise<string> {
  const tryFetch = async (target: string): Promise<string> => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 7000);
    try {
      const res = await fetch(target, { signal: ctrl.signal });
      if (!res.ok) return '';
      const blob = await res.blob();
      if (!blob.type.startsWith('image/') || blob.size < 1200) return '';
      return await new Promise<string>((resolve) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result));
        r.onerror = () => resolve('');
        r.readAsDataURL(blob);
      });
    } catch {
      return '';
    } finally {
      clearTimeout(timer);
    }
  };

  const isStaticPages =
    typeof window !== 'undefined' && window.location.hostname.endsWith('.github.io');
  if (isStaticPages) {
    return await tryFetch(imgUrl);
  }

  // Prefer local proxy first to avoid CORS/referrer issues, fallback to direct
  const viaProxy = await tryFetch(`/api/image-proxy?url=${encodeURIComponent(imgUrl)}`);
  if (viaProxy) return viaProxy;
  return await tryFetch(imgUrl);
}

export async function fetchTopicRealImages(topic: string): Promise<string[]> {
  const clean = normalizeQuery(topic) || topic.trim();
  if (!clean) return [];

  const isStaticHost =
    typeof window !== 'undefined' &&
    (window.location.hostname.endsWith('.github.io') || window.location.protocol === 'file:');

  const kw = extractVisualKeywords(clean).slice(0, 2).join(' ') || clean;
  const urls: string[] = [];

  if (!isStaticHost) {
    try {
      const serverData = (await fetchJsonWithTimeout(
        `/api/media/search?q=${encodeURIComponent(clean)}&type=image&topic=${encodeURIComponent(clean)}`,
        6500
      )) as { items?: AccurateMediaItem[] } | null;
      for (const item of serverData?.items || []) {
        if (item.mediaType === 'image' && item.previewUrl && !urls.includes(item.previewUrl)) {
          urls.push(item.previewUrl);
        }
        if (urls.length >= 6) break;
      }
    } catch {
      // Fallback below
    }
  }

  if (urls.length < 4) {
    const tokens = clean
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((t) => t.length >= 3);
    const hasBookIntent = /\b(book|books|novel|library|notebook|buku|perpustakaan|catatan)\b/i.test(clean);
    const isRelevantClientHit = (titleText: string, srcUrl?: string) => {
      const low = titleText.toLowerCase();
      if (srcUrl && /\.(pdf|djvu)\//i.test(srcUrl)) return false;
      if (/(flag of|coat of arms|emblem of|locator map|blank map|diagram|logo|signature)/.test(low)) {
        return false;
      }
      if (!hasBookIntent && /\b(open book|notebook|textbook|library|bookshelf|office desk|paperback)\b/i.test(low)) {
        return false;
      }
      return tokens.length === 0 || tokens.some((t) => new RegExp(`(?:^|[^a-z0-9])${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i').test(low));
    };

    const endpoints = [
      `https://api.openverse.org/v1/images/?q=${encodeURIComponent(kw)}&page_size=12&mature=false`,
      `https://en.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(
        clean
      )}&gsrlimit=6&prop=pageimages&piprop=thumbnail&pithumbsize=1280&format=json&origin=*`,
      `https://id.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(
        clean
      )}&gsrlimit=5&prop=pageimages&piprop=thumbnail&pithumbsize=1280&format=json&origin=*`,
      `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(
        kw
      )}&gsrnamespace=6&gsrlimit=8&prop=imageinfo&iiprop=url|mime&iiurlwidth=1080&format=json&origin=*`,
    ];

    for (const ep of endpoints) {
      if (ep.includes('api.openverse.org')) {
        const ovData = (await fetchJsonWithTimeout(ep, 4500)) as {
          results?: Array<{ id?: string; title?: string; thumbnail?: string }>;
        } | null;
        for (const r of ovData?.results || []) {
          const thumb = r.thumbnail || (r.id ? `https://api.openverse.org/v1/images/${r.id}/thumb/` : '');
          if (thumb && r.title && isRelevantClientHit(r.title) && !urls.includes(thumb)) {
            urls.push(thumb);
          }
          if (urls.length >= 6) break;
        }
        if (urls.length >= 6) break;
        continue;
      }

      const data = (await fetchJsonWithTimeout(ep, 4500)) as {
        query?: {
          pages?: Record<
            string,
            {
              title?: string;
              thumbnail?: { source?: string };
              imageinfo?: Array<{ thumburl?: string; url?: string; mime?: string }>;
            }
          >;
        };
      } | null;
      const pages = Object.values(data?.query?.pages ?? {});
      for (const p of pages) {
        const titleStr = String(p?.title || '');
        const src =
          p?.thumbnail?.source ||
          p?.imageinfo?.[0]?.thumburl ||
          p?.imageinfo?.[0]?.url;
        if (!src || !/\.(jpe?g|png|webp)(\?|$)/i.test(src)) continue;
        if (!isRelevantClientHit(titleStr, src)) continue;
        if (!urls.includes(src)) {
          urls.push(src);
        }
      }
      if (urls.length >= 6) break;
    }
  }

  const proxyPrefix = '/api/image-proxy?url=';
  const results = await Promise.all(
    urls.slice(0, 6).map((u) => {
      if (u.startsWith(proxyPrefix)) {
        const raw = u.slice(proxyPrefix.length);
        try {
          return fetchImageAsDataUrl(decodeURIComponent(raw));
        } catch {
          return fetchImageAsDataUrl(raw);
        }
      }
      return fetchImageAsDataUrl(u);
    })
  );
  return results.filter(Boolean);
}

export async function searchAccurateMediaForScene(
  query: string,
  aspectRatio: AspectRatio,
  preferVideo = true,
  projectTopic?: string,
  sceneNarration?: string
): Promise<AccurateMediaItem[]> {
  const clean = normalizeQuery(query) || query.trim();
  if (!clean) return [];

  const isStaticHost =
    typeof window !== 'undefined' &&
    (window.location.hostname.endsWith('.github.io') || window.location.protocol === 'file:');

  if (!isStaticHost) {
    try {
      const topicParam = projectTopic?.trim() ? `&topic=${encodeURIComponent(projectTopic.trim().slice(0, 100))}` : '';
      const narrationParam = sceneNarration?.trim()
        ? `&narration=${encodeURIComponent(sceneNarration.trim().slice(0, 140))}`
        : '';
      const data = (await fetchJsonWithTimeout(
        `/api/media/search?q=${encodeURIComponent(clean)}&type=${preferVideo ? 'all' : 'image'}${topicParam}${narrationParam}`,
        8500
      )) as { items?: AccurateMediaItem[] } | null;

      if (data?.items) {
        return [...data.items].sort((a, b) => {
          const aLandscape = (a.width || 16) >= (a.height || 9);
          const wantLandscape = aspectRatio === '16:9';
          const ratioBonusA = a.width && a.height ? (aLandscape === wantLandscape ? 8 : 0) : 0;
          const bLandscape = (b.width || 16) >= (b.height || 9);
          const ratioBonusB = b.width && b.height ? (bLandscape === wantLandscape ? 8 : 0) : 0;
          return b.score + ratioBonusB - (a.score + ratioBonusA);
        });
      }
    } catch {
      // Fallback below
    }
  }

  // Fallback: direct Wikipedia/Openverse filtered image search only on static host / network error
  const imgs = await fetchTopicRealImages(clean);
  return imgs.map((dataUrl, i) => ({
    id: `fallback-img-${i + 1}`,
    title: `${clean} (${i + 1})`,
    mediaType: 'image',
    url: dataUrl,
    previewUrl: dataUrl,
    source: 'Wikipedia Media',
    sourcePageUrl: `https://en.wikipedia.org/wiki/${encodeURIComponent(clean.replace(/\s+/g, '_'))}`,
    score: 72 - i * 4,
  }));
}

export async function downloadMediaItemForCanvas(item: AccurateMediaItem): Promise<{
  mediaType: 'video' | 'image';
  dataUrl: string;
  blob?: Blob;
}> {
  if (item.previewUrl.startsWith('data:')) {
    return { mediaType: 'image', dataUrl: item.previewUrl };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 16000);
  try {
    const res = await fetch(item.previewUrl, { signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const blob = await res.blob();
    if (item.mediaType === 'video' || blob.type.startsWith('video/')) {
      const url = URL.createObjectURL(blob);
      return { mediaType: 'video', dataUrl: url, blob };
    }
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error('Gagal membaca gambar.'));
      reader.readAsDataURL(blob);
    });
    return { mediaType: 'image', dataUrl };
  } finally {
    clearTimeout(timer);
  }
}
