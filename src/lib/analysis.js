import { groqCall, MODELS, parseJSON, truncate } from './groq.js'

function safeParse(raw, fallback) {
  try { return parseJSON(raw) } catch { return fallback }
}

function splitSentences(text) {
  return (text || '')
    .replace(/\s+/g, ' ')
    .split(/(?<=[.!?])\s+/)
    .map(s => s.trim())
    .filter(Boolean)
}

function uniq(arr) {
  return [...new Set(arr)]
}

function inferParty(text) {
  const t = text.toLowerCase()
  if (/(plaintiff|claimant|applicant|soc|statement of claim)/.test(t) && /(defendant|respondent|defence)/.test(t)) return 'Both'
  if (/(defendant|respondent|defence)/.test(t)) return 'Defendant'
  return 'Plaintiff'
}

function inferStatus(sentence) {
  const s = sentence.toLowerCase()
  if (/(deny|denied|dispute|disputed|contend|contest|reject)/.test(s)) return 'Disputed'
  if (/(admit|admitted|agreed|agree|accept|accepted)/.test(s)) return 'Agreed'
  return 'Unclear'
}

function extractDates(text) {
  const matches = text.match(/\b(20\d{2}-\d{2}-\d{2}|\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4}|\d{1,2}\s+[A-Z][a-z]+\s+20\d{2})\b/g) || []
  return uniq(matches)
}

function normalizeDate(raw) {
  if (!raw) return null
  if (/^20\d{2}-\d{2}-\d{2}$/.test(raw)) return raw
  const d = new Date(raw)
  if (Number.isNaN(d.getTime())) return null
  return d.toISOString().slice(0, 10)
}

function detectIssues(text) {
  const t = (text || '').toLowerCase()
  const rules = [
    ['Breach of contract', /(breach|contract|agreement|obligation|clause)/],
    ['Delay / non-performance', /(delay|late|deadline|deliver|delivery|milestone)/],
    ['Payment dispute', /(invoice|payment|paid|unpaid|fee|amount owing|debt)/],
    ['Misrepresentation', /(represent|misleading|assurance|promise|induced)/],
    ['Termination', /(terminate|termination|repudiat|rescission)/],
    ['Causation / loss', /(loss|damage|causation|caused|mitigat)/],
    ['Documentary gaps', /(missing|not produced|not provided|no record|no evidence)/],
    ['Witness credibility', /(witness|credib|recollection|inconsisten|contradict)/],
  ]
  return rules.filter(([, rx]) => rx.test(t)).map(([label]) => label)
}

function buildLocalAnalysis(pleadings, defence, docs) {
  const combined = [pleadings, defence, docs].filter(Boolean).join('\n\n')
  const allSentences = splitSentences(combined)
  const candidates = allSentences
    .filter(s => s.length > 40 && s.length < 240)
    .slice(0, 18)

  const facts = candidates.slice(0, 12).map((sentence, idx) => ({
    id: idx + 1,
    fact: sentence,
    pleadedBy: inferParty(sentence),
    status: inferStatus(sentence),
    source: idx < 4 ? 'Pleadings' : idx < 8 ? 'Defence' : 'Documents',
    evidence: [
      { type: sentence.toLowerCase().includes('email') ? 'supporting' : 'neutral', description: 'Extracted from uploaded materials' },
    ],
    notes: 'Local analysis engine generated this issue summary from the supplied text. Verify against the source document.',
    date: normalizeDate(extractDates(sentence)[0]),
  }))

  const issues = detectIssues(combined)
  const missingFacts = [
    !/executed|signed/.test(combined.toLowerCase()) ? { gap: 'Execution / agreement formation evidence is unclear', significance: 'The formation of the operative agreement may need tighter documentary proof.' } : null,
    !/email|letter|message/.test(combined.toLowerCase()) ? { gap: 'Limited contemporaneous communications identified', significance: 'Emails or messages would likely sharpen chronology and credibility.' } : null,
    !/loss|damage|invoice|amount/.test(combined.toLowerCase()) ? { gap: 'Quantum / loss material is underdeveloped', significance: 'Relief and settlement posture depend on proving measurable loss.' } : null,
  ].filter(Boolean)

  const timelineDates = extractDates(combined).slice(0, 8)
  const timeline = timelineDates.map((d, i) => ({
    date: normalizeDate(d) || `2025-01-${String(i + 1).padStart(2, '0')}`,
    label: facts[i]?.fact?.slice(0, 48) || `Event ${i + 1}`,
    party: facts[i]?.pleadedBy || 'Neutral',
    significance: i < 3 ? 'high' : i < 6 ? 'medium' : 'low',
    factId: facts[i]?.id,
  }))

  const disputed = facts.filter(f => f.status === 'Disputed').length
  const agreed = facts.filter(f => f.status === 'Agreed').length
  const unclear = facts.filter(f => f.status === 'Unclear').length

  const plaintiffScore = {
    overall: Math.max(35, Math.min(85, 58 + agreed * 4 - disputed * 2)),
    factualStrength: Math.max(35, Math.min(90, 55 + agreed * 5)),
    evidenceQuality: Math.max(30, Math.min(85, 45 + (docs ? 15 : 0) + (pleadings ? 10 : 0))),
    legalExposure: Math.max(30, Math.min(85, 50 + disputed * 2)),
    strengths: uniq([issues[0], docs ? 'Broader document collection available' : null, agreed ? 'Some pleaded matters appear capable of being framed as common ground' : null].filter(Boolean)),
    weaknesses: uniq([missingFacts[0]?.gap, disputed ? 'Multiple issues appear actively contested' : null].filter(Boolean)),
  }

  const defendantScore = {
    overall: Math.max(35, Math.min(85, 54 + disputed * 3 - agreed * 2)),
    factualStrength: Math.max(35, Math.min(90, 50 + disputed * 4)),
    evidenceQuality: Math.max(30, Math.min(85, 42 + (defence ? 15 : 0))),
    legalExposure: Math.max(30, Math.min(85, 48 + agreed * 3)),
    strengths: uniq([disputed ? 'Pleadings reveal multiple live points of contest' : null, defence ? 'Defence narrative is present for issue framing' : null].filter(Boolean)),
    weaknesses: uniq([missingFacts[1]?.gap, agreed ? 'Some facts may be difficult to row back from if already admitted' : null].filter(Boolean)),
  }

  const briefing = [
    `This matter appears to centre on ${issues.slice(0, 2).join(' and ').toLowerCase() || 'a pleaded commercial dispute'} across the uploaded pleadings, defence, and supporting materials.`,
    `${facts.length} factual propositions were extracted by the local analysis engine, with ${disputed} disputed, ${agreed} agreed, and ${unclear} unclear.`,
    missingFacts.length ? `Immediate pressure points include ${missingFacts.slice(0, 2).map(g => g.gap.toLowerCase()).join(' and ')}.` : 'The current materials are reasonably coherent, though source verification remains essential.',
    `This local mode is designed to feel responsive and structured even without a live API call; treat it as a triage layer rather than final legal analysis.`,
  ].join(' ')

  const defensibility = `Plaintiff outlook: ${plaintiffScore.overall}/100. The extracted record suggests the claimant side can probably frame a coherent chronology, but proof strength will turn on whether the underlying communications and loss material can be pinned down with precision.\n\nDefendant outlook: ${defendantScore.overall}/100. The defence appears to have room to contest factual framing, causation, and completeness of the record, although any admissions or documentary anchors may narrow that room quickly.`

  const precedentGaps = uniq(issues).slice(0, 4).map(issue => ({
    issue,
    note: `Needs targeted authority review to convert the current factual pattern into a cleaner litigation strategy on ${issue.toLowerCase()}.`,
  }))

  return {
    briefing,
    facts,
    missingFacts,
    defensibility,
    plaintiffScore,
    defendantScore,
    precedentGaps,
    timeline,
  }
}

/**
 * @param {string} apiKey
 * @param {string} pleadings
 * @param {string} defence
 * @param {string} docs
 * @param {(step: string, model: string) => void} onProgress
 */
export async function runAnalysisPipeline(apiKey, pleadings, defence, docs, onProgress) {
  const matterContext = `PLEADINGS:\n${truncate(pleadings, 12000, 'Pleadings')}\n\nDEFENCE:\n${truncate(defence, 12000, 'Defence')}\n\nDOCUMENT COLLECTION SUMMARY:\n${truncate(docs, 12000, 'Document collection')}`

  if (!apiKey) {
    onProgress('Local engine mode — parsing documents and building matter map…', 'local-heuristic-engine')
    await new Promise(r => setTimeout(r, 250))
    return { result: buildLocalAnalysis(pleadings, defence, docs), matterContext }
  }

  try {
    onProgress('Step 1/2 — Preparing matter context…', MODELS.FAST)

    const prompt = `You are a senior litigation analyst. Analyse these legal materials and return structured JSON only — no markdown, no preamble.

${matterContext}

Return ONLY valid JSON in this exact shape:
{
  "briefing": "3–4 sentence executive summary of the matter and key battlegrounds",
  "facts": [
    {
      "id": 1,
      "fact": "Precise factual statement",
      "pleadedBy": "Plaintiff",
      "status": "Disputed",
      "source": "SOC ¶3",
      "evidence": [{ "type": "supporting", "description": "Description" }],
      "notes": "Analytical note",
      "date": "YYYY-MM-DD or null"
    }
  ],
  "missingFacts": [{ "gap": "Description", "significance": "Why it matters" }],
  "defensibility": "Detailed per-party assessment: strengths, weaknesses, risks",
  "plaintiffScore": {
    "overall": 65, "factualStrength": 70, "evidenceQuality": 60, "legalExposure": 65,
    "strengths": ["strength 1"], "weaknesses": ["weakness 1"]
  },
  "defendantScore": {
    "overall": 55, "factualStrength": 50, "evidenceQuality": 55, "legalExposure": 60,
    "strengths": ["strength 1"], "weaknesses": ["weakness 1"]
  },
  "precedentGaps": [{ "issue": "Legal issue", "note": "Why it is a research priority" }],
  "timeline": [
    { "date": "YYYY-MM-DD", "label": "Event label", "party": "Neutral", "significance": "high", "factId": 1 }
  ]
}

Extract 8–16 facts. Timeline 6–12 events. Be legally rigorous.`

    onProgress('Step 2/2 — Extracting facts and building matrix…', MODELS.ANALYSIS)

    const raw = await groqCall(apiKey, {
      model: MODELS.ANALYSIS,
      maxTokens: 4096,
      temperature: 0.15,
      messages: [{ role: 'user', content: prompt }],
    })

    const parsed = safeParse(raw, null)
    if (!parsed) throw new Error('Model returned non-JSON output')

    const defaultScore = { overall: 50, factualStrength: 50, evidenceQuality: 50, legalExposure: 50, strengths: [], weaknesses: [] }
    return {
      result: {
        briefing: parsed.briefing ?? '',
        facts: parsed.facts ?? [],
        missingFacts: parsed.missingFacts ?? [],
        defensibility: parsed.defensibility ?? '',
        precedentGaps: parsed.precedentGaps ?? [],
        timeline: parsed.timeline ?? [],
        plaintiffScore: parsed.plaintiffScore ?? defaultScore,
        defendantScore: parsed.defendantScore ?? defaultScore,
      },
      matterContext,
    }
  } catch (error) {
    onProgress('Groq unavailable — falling back to local matter engine…', 'local-heuristic-engine')
    await new Promise(r => setTimeout(r, 300))
    return { result: buildLocalAnalysis(pleadings, defence, docs), matterContext: `${matterContext}\n\n[FALLBACK NOTE: Groq request failed and the local engine was used instead.]` }
  }
}

export async function generateCrossExam(apiKey, fact, context, onProgress) {
  if (!apiKey) {
    onProgress('Generating local cross-examination prompts…', 'local-heuristic-engine')
    return [
      `You say "${fact}". What primary contemporaneous document proves that proposition?`,
      `Who exactly was present when that event occurred, and what is the source of your recollection?`,
      `What would you say is the single strongest inconsistency between your account and the pleaded defence?`,
      `Can you identify the date, communication, or document that most clearly fixes this event in time?`,
      `If the court rejected part of this version of events, which remaining facts still support your case?`,
    ]
  }

  onProgress('Generating cross-examination questions…', MODELS.ANALYSIS)
  const raw = await groqCall(apiKey, {
    model: MODELS.ANALYSIS,
    maxTokens: 600,
    temperature: 0.3,
    messages: [{
      role: 'user',
      content: `You are a senior trial advocate. Generate 5 sharp cross-examination questions for the opposing witness on this fact:\n\nFACT: ${fact}\n\nCASE CONTEXT:\n${context}\n\nReturn ONLY a JSON array of 5 question strings. No preamble.`,
    }],
  })
  return safeParse(raw, [])
}

export async function generateDraftLetter(apiKey, type, context, onProgress) {
  if (!apiKey) {
    onProgress(`Drafting ${type} locally…`, 'local-heuristic-engine')
    return `[DATE]\n\n[RECIPIENT]\n[ADDRESS]\n\nDear Sir/Madam,\n\nRe: ${type}\n\nWe act in relation to the above matter. Based on the current materials, our preliminary position is that there are live issues requiring prompt clarification and preservation of relevant evidence. This draft has been generated in local mode, so it should be treated as a structured first draft only.\n\nPlease provide your substantive response within 7 days, failing which our client reserves all rights.\n\nYours faithfully,\n[YOUR FIRM]`
  }

  onProgress(`Drafting ${type}…`, MODELS.ANALYSIS)
  return groqCall(apiKey, {
    model: MODELS.ANALYSIS,
    maxTokens: 900,
    temperature: 0.3,
    messages: [{
      role: 'user',
      content: `You are a senior litigation solicitor. Draft a professional ${type} based on this matter:\n\n${context}\n\nUse [PARTY NAME], [DATE], [ADDRESS] placeholders where needed. Return only the letter text.`,
    }],
  })
}

export async function generatePrecedentGaps(apiKey, context, onProgress) {
  if (!apiKey) {
    onProgress('Refreshing local precedent priorities…', 'local-heuristic-engine')
    const issues = detectIssues(context)
    return issues.slice(0, 4).map(issue => ({
      issue,
      note: `Review authority addressing ${issue.toLowerCase()} against the current pleaded factual pattern.`,
    }))
  }

  onProgress('Identifying precedent gaps…', MODELS.CHAT)
  const raw = await groqCall(apiKey, {
    model: MODELS.CHAT,
    maxTokens: 500,
    temperature: 0.2,
    messages: [{
      role: 'user',
      content: `Review this legal matter and identify 3–5 novel legal issues with limited precedent. Return ONLY a JSON array: [{"issue":"...","note":"..."}]. No preamble.\n\nCONTEXT:\n${context}`,
    }],
  })
  return safeParse(raw, [])
}

export function generateLocalChatReply(question, matter) {
  const q = (question || '').toLowerCase()
  const facts = matter?.analysis?.facts ?? []
  const disputed = facts.filter(f => f.status === 'Disputed')
  const agreed = facts.filter(f => f.status === 'Agreed')
  const gaps = matter?.analysis?.missingFacts ?? []

  if (/plaintiff|claimant/.test(q)) {
    return `Local view: the plaintiff case currently looks strongest on ${matter.analysis?.plaintiffScore?.strengths?.slice(0,2).join(' and ') || 'the coherence of the pleaded chronology'}. The best immediate move is to tie those themes to contemporaneous documents and tighten any loss evidence.`
  }
  if (/defendant|risk/.test(q)) {
    return `Local view: the defendant's biggest exposure appears to sit around ${agreed[0]?.fact?.slice(0, 120) || 'any fact that is effectively admitted or well documented'}. A defence strategy should stress causation, completeness of the record, and any missing proof on loss.`
  }
  if (/evidence|document/.test(q)) {
    return `Local triage says the most important missing material is ${gaps[0]?.gap?.toLowerCase() || 'the documentary chain around the key events'}. I would next gather contemporaneous emails, signed agreements, and anything that fixes dates or quantum.`
  }
  return `Local engine answer: I can see ${facts.length} extracted facts, with ${disputed.length} disputed and ${agreed.length} agreed. The key strategic theme is to convert the current narrative into a cleaner evidentiary record, especially around ${gaps[0]?.gap?.toLowerCase() || 'the most contested factual issues'}.`
}
