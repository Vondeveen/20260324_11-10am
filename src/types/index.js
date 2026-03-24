/**
 * @typedef {'supporting'|'harmful'|'neutral'} EvidenceType
 * @typedef {{ type: EvidenceType, description: string }} Evidence
 *
 * @typedef {{
 *   id: number,
 *   fact: string,
 *   pleadedBy: 'Plaintiff'|'Defendant'|'Both',
 *   status: 'Disputed'|'Agreed'|'Unclear',
 *   source: string,
 *   evidence: Evidence[],
 *   notes: string,
 *   date?: string
 * }} Fact
 *
 * @typedef {{ gap: string, significance: string }} MissingFact
 * @typedef {{ issue: string, note: string }} PrecedentGap
 *
 * @typedef {{
 *   overall: number,
 *   factualStrength: number,
 *   evidenceQuality: number,
 *   legalExposure: number,
 *   strengths: string[],
 *   weaknesses: string[]
 * }} PartyScores
 *
 * @typedef {{
 *   date: string,
 *   label: string,
 *   party: 'Plaintiff'|'Defendant'|'Both'|'Neutral',
 *   significance: 'high'|'medium'|'low',
 *   factId?: number
 * }} TimelineEvent
 *
 * @typedef {{
 *   id: string,
 *   name: string,
 *   slot: 'pleadings'|'defence'|'docs',
 *   text: string,
 *   preview: string,
 *   wordCount: number,
 *   charCount: number,
 *   status: 'processed'|'pending'|'error',
 *   reviewed?: boolean,
 *   uploadedAt: number
 * }} MatterDocument
 *
 * @typedef {{
 *   briefing: string,
 *   facts: Fact[],
 *   missingFacts: MissingFact[],
 *   defensibility: string,
 *   plaintiffScore: PartyScores,
 *   defendantScore: PartyScores,
 *   precedentGaps: PrecedentGap[],
 *   timeline: TimelineEvent[]
 * }} AnalysisResult
 *
 * @typedef {{
 *   id: string,
 *   name: string,
 *   createdAt: number,
 *   updatedAt: number,
 *   analysis: AnalysisResult|null,
 *   matterContext: string,
 *   documents?: MatterDocument[]
 * }} Matter
 *
 * @typedef {{ role: 'user'|'assistant', content: string, timestamp: number }} ChatMessage
 */
export {}
