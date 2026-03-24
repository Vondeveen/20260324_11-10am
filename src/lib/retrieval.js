function tokenize(text) {
  return (text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(t => t.length > 2 && !STOPWORDS.has(t))
}

const STOPWORDS = new Set(['the','and','for','with','that','this','from','into','your','have','were','been','their','they','them','there','then','than','what','when','where','which','while','would','could','should','about','against','under','over','between','being','also','such','only','more','most','some','very','will','just','does','did','done','cant','dont','not','all','any','our','out','are','was','had','has','but','its','you','use','used','using','can'])

function splitIntoChunks(text, size = 360) {
  const clean = (text || '').replace(/\s+/g, ' ').trim()
  if (!clean) return []
  const sentences = clean.split(/(?<=[.!?])\s+/)
  const chunks = []
  let current = ''
  for (const sentence of sentences) {
    if ((current + ' ' + sentence).trim().length > size && current) {
      chunks.push(current.trim())
      current = sentence
    } else {
      current += ' ' + sentence
    }
  }
  if (current.trim()) chunks.push(current.trim())
  return chunks
}

function overlapScore(queryTokens, text) {
  if (!queryTokens.length || !text) return 0
  const hay = tokenize(text)
  if (!hay.length) return 0
  const bag = new Map()
  hay.forEach(t => bag.set(t, (bag.get(t) || 0) + 1))
  let score = 0
  for (const token of queryTokens) score += bag.has(token) ? 1 + Math.min(2, bag.get(token) * 0.2) : 0
  return score
}

export function findRelevantExcerpts(documents, query, limit = 5) {
  const queryTokens = tokenize(query)
  const ranked = []
  for (const doc of documents || []) {
    const chunks = splitIntoChunks(doc.text || doc.preview || '')
    chunks.forEach((chunk, idx) => {
      const score = overlapScore(queryTokens, chunk)
      if (score > 0) ranked.push({
        docId: doc.id,
        docName: doc.name,
        slot: doc.slot,
        score,
        chunkIndex: idx,
        excerpt: chunk,
      })
    })
  }
  return ranked.sort((a, b) => b.score - a.score).slice(0, limit)
}

export function findBestDocMatches(documents, query, limit = 4) {
  const queryTokens = tokenize(query)
  return (documents || [])
    .map(doc => ({
      id: doc.id,
      name: doc.name,
      slot: doc.slot,
      score: overlapScore(queryTokens, [doc.name, doc.preview, doc.text].join(' ')),
      reviewed: !!doc.reviewed,
      wordCount: doc.wordCount || 0,
    }))
    .filter(d => d.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
}

export function linkFactsToDocuments(facts, documents) {
  return (facts || []).map(fact => ({
    factId: fact.id,
    fact: fact.fact,
    matches: findRelevantExcerpts(documents, `${fact.fact} ${fact.source || ''}`, 2),
  }))
}

export function buildIssueBuckets(documents) {
  const joined = (documents || []).map(d => d.text || d.preview || '').join('\n')
  const rules = [
    ['Breach / obligations', /(breach|obligation|agreement|contract|clause|warranty)/gi],
    ['Delay / delivery', /(delay|delivery|delivered|deadline|milestone|late|timeline)/gi],
    ['Payment / quantum', /(invoice|payment|amount|debt|owing|loss|damage|quantum)/gi],
    ['Termination / repudiation', /(terminate|termination|repudiation|repudiate|rescission)/gi],
    ['Communications', /(email|message|call|meeting|letter|correspondence)/gi],
    ['Credibility / dispute', /(deny|denied|dispute|disputed|contradict|inconsistent|credibility)/gi],
  ]
  return rules.map(([label, rx]) => ({ label, count: (joined.match(rx) || []).length })).filter(x => x.count > 0).sort((a, b) => b.count - a.count)
}

export function buildSlotBreakdown(documents) {
  const base = { pleadings: 0, defence: 0, docs: 0 }
  for (const doc of documents || []) base[doc.slot] = (base[doc.slot] || 0) + 1
  return base
}
