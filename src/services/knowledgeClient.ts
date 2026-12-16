import { KnowledgeReference } from '../types/studio';

export interface KnowledgeBrief {
  query: string;
  summary: string;
  keyFacts: string[];
  relatedTopics: string[];
  references: KnowledgeReference[];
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
    .filter((s) => s.length >= 28 && s.length <= 280);
}

function normalizeQuery(topic: string): string {
  return topic
    .replace(
      /^(cara kerja|cara|bagaimana|kenapa|mengapa|apa itu|sejarah|fakta|rahasia|penjelasan|tips|analisis|panduan)\s+/i,
      ''
    )
    .replace(/\s+(dan\s+kenapa.*|yang\s+bikin.*|bekerja.*|berfungsi.*|secara\s+lengkap.*|untuk\s+pemula.*)$/i, '')
    .replace(/[?!.]+$/g, '')
    .trim();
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
      source: lang === 'id' ? 'Wikipedia Indonesia' : 'Wikipedia English',
      snippet: sentences[0] || extract.slice(0, 160),
    });
  }

  return { facts: facts.slice(0, 8), summary, references };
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
          snippet: facts[0] || cleanText(data.AbstractText || '').slice(0, 160),
        }
      : undefined;

  return { facts: facts.slice(0, 5), related, reference };
}

export async function researchTopicKnowledge(topic: string, language: string): Promise<KnowledgeBrief> {
  const rawTopic = topic.trim();
  if (!rawTopic) {
    return { query: '', summary: '', keyFacts: [], relatedTopics: [], references: [] };
  }

  const normalized = normalizeQuery(rawTopic) || rawTopic;
  const queries = Array.from(new Set([rawTopic, normalized]));
  const primaryQuery = queries[0];
  const secondaryQuery = queries[1] || primaryQuery;

  const [wikiId, wikiEn, ddg] = await Promise.all([
    queryWikipedia('id', secondaryQuery),
    queryWikipedia('en', secondaryQuery),
    queryDuckDuckGo(secondaryQuery),
  ]);

  const orderedFacts: string[] = [];
  const preferEnglish = language === 'English';
  const pools = preferEnglish
    ? [wikiEn.facts, ddg.facts, wikiId.facts, ddg.related]
    : [wikiId.facts, wikiEn.facts, ddg.facts, ddg.related];

  for (const pool of pools) {
    for (const f of pool) {
      if (orderedFacts.length >= 8) break;
      if (!orderedFacts.includes(f)) orderedFacts.push(f);
    }
  }

  const references: KnowledgeReference[] = [
    ...(preferEnglish ? wikiEn.references : wikiId.references),
    ...(preferEnglish ? wikiId.references : wikiEn.references),
    ...(ddg.reference ? [ddg.reference] : []),
  ].slice(0, 5);

  const summary =
    (preferEnglish ? wikiEn.summary || wikiId.summary : wikiId.summary || wikiEn.summary) ||
    orderedFacts.slice(0, 2).join(' ') ||
    '';

  return {
    query: primaryQuery,
    summary,
    keyFacts: orderedFacts,
    relatedTopics: ddg.related,
    references,
  };
}

export async function fetchTopicRealImages(topic: string): Promise<string[]> {
  const clean = normalizeQuery(topic) || topic.trim();
  if (!clean) return [];

  const endpoints = [
    `https://en.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(
      clean
    )}&gsrlimit=6&prop=pageimages&piprop=thumbnail&pithumbsize=1280&format=json&origin=*`,
    `https://id.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(
      clean
    )}&gsrlimit=5&prop=pageimages&piprop=thumbnail&pithumbsize=1280&format=json&origin=*`,
  ];

  const urls: string[] = [];
  for (const ep of endpoints) {
    const data = (await fetchJsonWithTimeout(ep, 4500)) as {
      query?: { pages?: Record<string, { thumbnail?: { source?: string } }> };
    } | null;
    const pages = Object.values(data?.query?.pages ?? {});
    for (const p of pages) {
      const src = p?.thumbnail?.source;
      if (src && /\.(jpe?g|png|webp)(\?|$)/i.test(src) && !urls.includes(src)) {
        urls.push(src);
      }
    }
    if (urls.length >= 5) break;
  }

  const dataUrls: string[] = [];
  await Promise.all(
    urls.slice(0, 5).map(async (imgUrl) => {
      try {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 5500);
        const res = await fetch(imgUrl, { signal: ctrl.signal });
        clearTimeout(timer);
        if (!res.ok) return;
        const blob = await res.blob();
        if (!blob.type.startsWith('image/')) return;
        const dUrl = await new Promise<string>((resolve) => {
          const r = new FileReader();
          r.onload = () => resolve(String(r.result));
          r.onerror = () => resolve('');
          r.readAsDataURL(blob);
        });
        if (dUrl) dataUrls.push(dUrl);
      } catch {
        // Ignore single image failure
      }
    })
  );

  return dataUrls;
}

