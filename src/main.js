import { store } from './store/index.js'
import { runAnalysisPipeline, generateCrossExam, generateDraftLetter, generatePrecedentGaps, generateLocalChatReply } from './lib/analysis.js'
import { extractTextFromFile } from './lib/pdfReader.js'
import { exportCSV, exportPDFReport } from './lib/export.js'
import { groqCall, MODELS } from './lib/groq.js'
import { findRelevantExcerpts, findBestDocMatches, linkFactsToDocuments, buildIssueBuckets, buildSlotBreakdown } from './lib/retrieval.js'

window.store = store

const pendingUploads = { pleadings: [], defence: [], docs: [] }
let selectedFact = null
let currentDraft = ''
let activeDocumentId = null
let docSearch = ''
let docFilter = 'all'

const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches
if (prefersDark) document.documentElement.classList.add('dark')
window.toggleDark = () => {
  document.documentElement.classList.toggle('dark')
  document.getElementById('dark-btn').textContent = document.documentElement.classList.contains('dark') ? '☀' : '☾'
}

const tabBar = document.getElementById('tab-bar')
tabBar.addEventListener('click', e => {
  const btn = e.target.closest('.tab-btn')
  if (!btn) return
  switchTab(btn.dataset.tab)
})

document.getElementById('fact-filters').addEventListener('click', e => {
  const btn = e.target.closest('.btn-pill')
  if (!btn) return
  document.querySelectorAll('#fact-filters .btn-pill').forEach(b => b.classList.remove('active'))
  btn.classList.add('active')
  const matter = store.activeMatter()
  if (matter?.analysis) renderFactTable(matter.analysis.facts, btn.dataset.filter)
})

const workbenchSearchEl = document.getElementById('workbench-search')
if (workbenchSearchEl) workbenchSearchEl.addEventListener('input', e => {
  renderWorkbench(store.activeMatter(), e.target.value)
})

store.subscribe(state => {
  const keyEl = document.getElementById('api-key')
  if (keyEl && document.activeElement !== keyEl) keyEl.value = state.apiKey

  renderMatterList(state)
  renderStatus(state)

  const matter = state.matters.find(m => m.id === state.activeMatterId)
  if (matter) {
    document.getElementById('topbar-title').textContent = matter.name
    renderMatterInputs(matter)
    if (matter.analysis) renderAnalysis(matter.analysis, state)
    renderDocumentsTab(matter)
    renderWorkbench(matter)
  } else {
    document.getElementById('topbar-title').textContent = 'Matter analysis'
    renderDocumentsTab(null)
    renderWorkbench(null)
  }
})

store.subscribe(() => {})
document.getElementById('api-key').value = store.getState().apiKey
renderMatterList(store.getState())
renderStatus(store.getState())
const initialMatter = store.activeMatter()
if (initialMatter) {
  renderMatterInputs(initialMatter)
  if (initialMatter.analysis) renderAnalysis(initialMatter.analysis, store.getState())
  renderDocumentsTab(initialMatter)
  renderWorkbench(initialMatter)
}

function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2)
}

function currentPendingOrMatterDocs() {
  const matter = store.activeMatter()
  if (matter?.documents?.length) return matter.documents
  return [...pendingUploads.pleadings, ...pendingUploads.defence, ...pendingUploads.docs]
}

function getActivityFeed(matter) {
  if (!matter) return []
  const docs = matter.documents ?? []
  const items = [
    ...docs.map(doc => ({ ts: doc.uploadedAt || matter.updatedAt, label: `Uploaded ${doc.name}`, meta: `${doc.slot} · ${doc.wordCount || 0} words` })),
    matter.analysis ? { ts: matter.updatedAt, label: 'Matter analysis generated', meta: `${matter.analysis.facts.length} facts · ${matter.analysis.missingFacts.length} gaps` } : null,
  ].filter(Boolean)
  return items.sort((a, b) => b.ts - a.ts).slice(0, 8)
}

function formatTs(ts) {
  try { return new Date(ts).toLocaleString() } catch { return '—' }
}

function scoreLabel(score) {
  if (score >= 6) return 'Strong match'
  if (score >= 3) return 'Useful match'
  return 'Light match'
}

function renderMatterList(state) {
  const el = document.getElementById('matter-list')
  el.innerHTML = ''
  if (!state.matters.length) {
    el.innerHTML = '<p style="font-size:.72rem;color:var(--text3);font-style:italic;padding:2px 4px">No matters yet</p>'
    return
  }
  state.matters.forEach(m => {
    const reviewed = (m.documents ?? []).filter(d => d.reviewed).length
    const totalDocs = (m.documents ?? []).length
    const div = document.createElement('div')
    div.className = 'matter-item' + (m.id === state.activeMatterId ? ' active' : '')
    div.innerHTML = `<div style="display:flex;flex-direction:column;min-width:0">
      <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${m.name}</span>
      <span style="font-size:.62rem;color:var(--text3)">${totalDocs} docs${totalDocs ? ` · ${reviewed}/${totalDocs} reviewed` : ''}</span>
    </div>
    <button class="matter-del" title="Delete" onclick="event.stopPropagation();store.deleteMatter('${m.id}')">✕</button>`
    div.addEventListener('click', () => store.setActiveMatter(m.id))
    el.appendChild(div)
  })
}

function renderMatterInputs(matter) {
  document.getElementById('matter-name').value = matter?.name === 'Untitled matter' ? '' : (matter?.name ?? '')
  ;['pleadings', 'defence', 'docs'].forEach(slot => {
    const host = document.getElementById('files-' + slot)
    host.innerHTML = ''
    const docs = (matter?.documents ?? []).filter(d => d.slot === slot)
    const source = docs.length ? docs : pendingUploads[slot]
    source.forEach(doc => host.appendChild(createUploadChip(doc)))
  })
}

function createUploadChip(doc) {
  const d = document.createElement('div')
  d.className = 'uz-file'
  d.textContent = `✓ ${doc.name} · ${doc.wordCount} words · ${doc.status}${doc.reviewed ? ' · reviewed' : ''}`
  return d
}

function analyseUploadedDocument(file, text, slot) {
  const clean = (text || '').trim()
  return {
    id: uid(),
    name: file.name,
    slot,
    text: clean,
    preview: clean.slice(0, 280) || '(No extractable text found)',
    wordCount: clean ? clean.split(/\s+/).filter(Boolean).length : 0,
    charCount: clean.length,
    status: clean ? 'processed' : 'error',
    reviewed: false,
    uploadedAt: Date.now(),
  }
}

window.triggerUpload = slot => {
  const input = document.getElementById('file-' + slot)
  if (input) input.click()
}

window.handleFiles = async (slot, files) => {
  if (!files?.length) return
  store.setStatus('Processing uploaded documents…', 'document-parser')
  for (const file of Array.from(files)) {
    try {
      const text = await extractTextFromFile(file)
      const analysed = analyseUploadedDocument(file, text, slot)
      pendingUploads[slot].push(analysed)
    } catch {
      pendingUploads[slot].push(analyseUploadedDocument(file, '', slot))
    }
  }
  renderMatterInputs(store.activeMatter())
  renderDocumentsTab(store.activeMatter())
  store.setStatus('Documents processed and ready for analysis.', 'document-parser')
}

window.newMatter = () => {
  store.newMatter()
  document.getElementById('matter-name').value = ''
  Object.keys(pendingUploads).forEach(k => pendingUploads[k] = [])
  ;['pleadings', 'defence', 'docs'].forEach(s => {
    document.getElementById('files-' + s).innerHTML = ''
    document.getElementById('txt-' + s).value = ''
    const input = document.getElementById('file-' + s)
    if (input) input.value = ''
  })
  activeDocumentId = null
  renderDocumentsTab(store.activeMatter())
}

window.runAnalysis = async () => {
  const apiKey = store.getState().apiKey.trim()
  const uploadedDocs = currentPendingOrMatterDocs()
  const pleadingsText = pendingUploads.pleadings.map(d => `[File: ${d.name}]\n${d.text}`).join('\n\n')
  const defenceText = pendingUploads.defence.map(d => `[File: ${d.name}]\n${d.text}`).join('\n\n')
  const docsText = pendingUploads.docs.map(d => `[File: ${d.name}]\n${d.text}`).join('\n\n')

  const pleadings = [pleadingsText, document.getElementById('txt-pleadings').value].filter(Boolean).join('\n\n').trim()
  const defence = [defenceText, document.getElementById('txt-defence').value].filter(Boolean).join('\n\n').trim()
  const docs = [docsText, document.getElementById('txt-docs').value].filter(Boolean).join('\n\n').trim()

  if (!pleadings && !defence && !docs) { store.setStatus('Upload documents or paste source text first.'); return }

  const btn = document.getElementById('run-btn')
  btn.disabled = true

  let matterId = store.getState().activeMatterId
  if (!matterId) matterId = store.newMatter()

  const matterName = document.getElementById('matter-name').value.trim()
  if (matterName) store.setMatterName(matterId, matterName)

  if (uploadedDocs.length) {
    store.setMatterDocuments(matterId, uploadedDocs)
  }

  try {
    const { result, matterContext } = await runAnalysisPipeline(apiKey, pleadings, defence, docs, (step, model) => store.setStatus(step, model))
    store.setAnalysis(matterId, result, matterContext)

    const factSummary = result.facts.map(f => `[${f.id}] ${f.fact} | ${f.pleadedBy} | ${f.status}`).join('\n')
    const gapSummary = result.missingFacts.map(m => `- ${m.gap}`).join('\n') || 'None identified'
    store.seedChat(matterId, [
      { role: 'user', content: `You are a senior legal strategy assistant.\n\nBRIEFING:\n${result.briefing}\n\nFACT MATRIX (${result.facts.length} facts):\n${factSummary}\n\nGAPS:\n${gapSummary}\n\nDEFENSIBILITY:\n${result.defensibility}\n\nAnswer as a senior litigator.`, timestamp: Date.now() },
      { role: 'assistant', content: apiKey ? 'Understood. I have the Groq-backed matter context loaded.' : 'Understood. I have the local matter map loaded and can help with triage-level strategy.', timestamp: Date.now() },
    ])

    Object.keys(pendingUploads).forEach(k => pendingUploads[k] = [])
    store.setStatus(`Analysis complete — ${result.facts.length} facts extracted.`, apiKey ? MODELS.ANALYSIS : 'local-heuristic-engine')
    renderMatterInputs(store.activeMatter())
    renderDocumentsTab(store.activeMatter())
    renderWorkbench(store.activeMatter())
  } catch (e) {
    store.setStatus('Error: ' + e.message)
  }

  btn.disabled = false
}

function renderAnalysis(a) {
  document.getElementById('m-total').textContent = a.facts.length
  document.getElementById('m-disputed').textContent = a.facts.filter(f => f.status === 'Disputed').length
  document.getElementById('m-agreed').textContent = a.facts.filter(f => f.status === 'Agreed').length
  document.getElementById('m-missing').textContent = a.missingFacts.length
  document.getElementById('m-plaintiff').textContent = (a.plaintiffScore?.overall ?? '—') + (a.plaintiffScore ? '/100' : '')
  document.getElementById('m-defendant').textContent = (a.defendantScore?.overall ?? '—') + (a.defendantScore ? '/100' : '')

  const bt = document.getElementById('briefing-text')
  bt.textContent = a.briefing
  bt.style.fontStyle = 'normal'
  bt.style.color = 'var(--text)'

  renderOverviewCards()
  const filter = document.querySelector('#fact-filters .active')?.dataset.filter ?? 'all'
  renderFactTable(a.facts, filter)
  renderScorecard(a)
  renderMissing(a)
  renderPrecedent(a.precedentGaps ?? [])
  renderReviewSummary()

  const def = document.getElementById('def-content')
  def.innerHTML = `<p style="font-size:.85rem;line-height:1.75;color:var(--text);white-space:pre-wrap">${a.defensibility}</p>`

  const cx = document.getElementById('cx-fact-select')
  cx.innerHTML = '<option value="">Select a fact…</option>'
  a.facts.forEach(f => {
    const opt = document.createElement('option')
    opt.value = f.id
    opt.textContent = `[${f.id}] ${f.fact.slice(0, 70)}${f.fact.length > 70 ? '…' : ''}`
    cx.appendChild(opt)
  })
}

function renderOverviewCards() {
  const matter = store.activeMatter()
  const docs = matter?.documents ?? []
  const reviewed = docs.filter(d => d.reviewed).length
  const issues = matter?.analysis?.precedentGaps?.slice(0, 3).map(g => g.issue).join(' · ') || 'No issues flagged yet'
  const linkedFacts = matter?.analysis ? linkFactsToDocuments(matter.analysis.facts, docs).filter(x => x.matches.length).length : 0
  document.getElementById('overview-cards').innerHTML = `
    <div class="overview-grid">
      <div class="card"><div class="overview-kicker">Matter overview</div><div class="overview-big">${docs.length} documents</div><div class="overview-copy">Structured uploads parsed and attached to the active matter.</div></div>
      <div class="card"><div class="overview-kicker">Review queue</div><div class="overview-big">${reviewed}/${docs.length || 0} reviewed</div><div class="overview-copy">Track which source documents your team has already checked.</div></div>
      <div class="card"><div class="overview-kicker">Priority issues</div><div class="overview-copy" style="font-size:.8rem;color:var(--text)">${issues}</div></div>
      <div class="card"><div class="overview-kicker">Linked evidence</div><div class="overview-big">${linkedFacts}</div><div class="overview-copy">Facts currently tied to at least one matching document excerpt.</div></div>
    </div>`
}

function renderFactTable(facts, filter) {
  const filtered = filter === 'all' ? facts : facts.filter(f => f.status === filter)
  if (!filtered.length) {
    document.getElementById('fact-table-wrap').innerHTML = '<div class="empty">No facts match this filter.</div>'
    return
  }
  let html = `<table class="fact-table"><thead><tr><th>#</th><th>Fact</th><th>Pleaded by</th><th>Status</th><th>Source</th></tr></thead><tbody>`
  filtered.forEach(f => {
    const pc = f.pleadedBy === 'Plaintiff' ? 'b-plaintiff' : f.pleadedBy === 'Defendant' ? 'b-defendant' : 'b-both'
    const sc = f.status === 'Disputed' ? 'b-disputed' : f.status === 'Agreed' ? 'b-agreed' : 'b-unclear'
    html += `<tr class="fact-row" data-id="${f.id}"><td style="color:var(--text3);font-family:var(--font-mono)">${f.id}</td><td>${f.fact}</td><td><span class="badge ${pc}">${f.pleadedBy}</span></td><td><span class="badge ${sc}">${f.status}</span></td><td style="color:var(--text2)">${f.source ?? '—'}</td></tr>`
  })
  html += '</tbody></table>'
  document.getElementById('fact-table-wrap').innerHTML = html
  document.querySelectorAll('.fact-row').forEach(row => row.addEventListener('click', () => openFactDetail(Number(row.dataset.id))))
}

function openFactDetail(id) {
  const matter = store.activeMatter()
  const fact = matter?.analysis?.facts.find(f => f.id === id)
  if (!fact) return
  selectedFact = fact
  document.querySelectorAll('.fact-row').forEach(r => r.classList.toggle('selected', Number(r.dataset.id) === id))
  document.getElementById('detail-fact').textContent = fact.fact
  document.getElementById('detail-meta').innerHTML = `
    <span class="badge ${fact.pleadedBy === 'Plaintiff' ? 'b-plaintiff' : fact.pleadedBy === 'Defendant' ? 'b-defendant' : 'b-both'}">${fact.pleadedBy}</span>
    <span class="badge ${fact.status === 'Disputed' ? 'b-disputed' : fact.status === 'Agreed' ? 'b-agreed' : 'b-unclear'}">${fact.status}</span>
    <span class="badge">${fact.source || 'Source unclear'}</span>`
  const matterDocs = matter?.documents ?? []
  const excerpts = findRelevantExcerpts(matterDocs, `${fact.fact} ${fact.source || ''}`, 3)
  const evHtml = (fact.evidence ?? []).map(ev => `<li style="font-size:.78rem;line-height:1.5"><span class="${ev.type === 'supporting' ? 'ev-icon-s' : ev.type === 'harmful' ? 'ev-icon-h' : 'ev-icon-n'}">●</span> ${ev.description}</li>`).join('')
  const citeHtml = excerpts.map(ex => `<li class="excerpt-hit"><div style="display:flex;justify-content:space-between;gap:.6rem;align-items:center"><strong>${escapeHtml(ex.docName)}</strong><span class="badge">${scoreLabel(ex.score)}</span></div><div style="font-size:.73rem;color:var(--text2);margin-top:.35rem">${escapeHtml(ex.excerpt.slice(0, 220))}${ex.excerpt.length > 220 ? '…' : ''}</div><div style="margin-top:.45rem"><button class="btn" style="padding:3px 8px;font-size:.68rem" onclick="openDocument('${ex.docId}');switchTab('documents')">Open source doc ↗</button></div></li>`).join('')
  document.getElementById('detail-evidence').innerHTML = (evHtml || '') + (citeHtml ? `<li style="list-style:none;margin-top:.55rem"><div class="overview-kicker">Matching source excerpts</div><ul style="list-style:none;display:flex;flex-direction:column;gap:.45rem;margin-top:.4rem">${citeHtml}</ul></li>` : '') || '<li style="color:var(--text3);font-size:.77rem">No evidence items linked.</li>'
  document.getElementById('detail-notes').textContent = selectedFact.notes ?? '—'
  document.getElementById('detail-panel').classList.add('open')
}

window.closeDetail = () => {
  document.getElementById('detail-panel').classList.remove('open')
  document.querySelectorAll('.fact-row').forEach(r => r.classList.remove('selected'))
  selectedFact = null
}

function renderScorecard(a) {
  const el = document.getElementById('scorecard-content')
  if (!a.plaintiffScore) { el.innerHTML = '<div class="empty">No scorecard data.</div>'; return }
  const makeCard = (title, scores, fillClass, colour) => {
    const bars = [['Factual strength', scores.factualStrength], ['Evidence quality', scores.evidenceQuality], ['Legal exposure', scores.legalExposure]].map(([lbl, val]) => `
      <div style="margin-bottom:.65rem"><div style="display:flex;justify-content:space-between;font-size:.7rem;color:var(--text2);margin-bottom:2px"><span>${lbl}</span><span>${val}</span></div><div class="score-track"><div class="score-fill ${fillClass}" style="width:${val}%"></div></div></div>`).join('')
    const strengths = (scores.strengths ?? []).map(s => `<li style="font-size:.73rem;color:var(--green-text);padding-left:12px;position:relative;margin-bottom:3px;line-height:1.4"><span style="position:absolute;left:0">●</span>${s}</li>`).join('')
    const weaknesses = (scores.weaknesses ?? []).map(w => `<li style="font-size:.73rem;color:var(--red-text);padding-left:12px;position:relative;margin-bottom:3px;line-height:1.4"><span style="position:absolute;left:0">●</span>${w}</li>`).join('')
    return `<div class="card"><div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:1rem"><span style="font-family:var(--font-d);font-size:.9rem">${title}</span><span style="font-family:var(--font-d);font-size:1.5rem;${colour}">${scores.overall}<span style="font-size:.75rem;color:var(--text3);font-family:var(--font)">/100</span></span></div>${bars}<div style="display:grid;grid-template-columns:1fr 1fr;gap:.75rem;margin-top:.75rem"><div><div style="font-size:.62rem;text-transform:uppercase;letter-spacing:.07em;color:var(--text3);margin-bottom:.4rem">Strengths</div><ul style="list-style:none">${strengths || '<li style="font-size:.72rem;color:var(--text3)">None identified</li>'}</ul></div><div><div style="font-size:.62rem;text-transform:uppercase;letter-spacing:.07em;color:var(--text3);margin-bottom:.4rem">Weaknesses</div><ul style="list-style:none">${weaknesses || '<li style="font-size:.72rem;color:var(--text3)">None identified</li>'}</ul></div></div></div>`
  }
  el.innerHTML = makeCard('Plaintiff', a.plaintiffScore, 'score-fill-blue', 'color:var(--blue-text)') + makeCard('Defendant', a.defendantScore, 'score-fill-purple', 'color:var(--purple-text)')
}

const PARTY_COLOUR = { Plaintiff: '#1a56b0', Defendant: '#5040c0', Both: '#0d7a72', Neutral: '#78786d' }
const SIG_R = { high: 9, medium: 7, low: 5 }
window.renderTimeline = function () {
  const matter = store.activeMatter()
  if (!matter?.analysis?.timeline?.length) return
  const events = [...matter.analysis.timeline].sort((a, b) => a.date < b.date ? -1 : 1)
  const svg = d3.select('#timeline-svg')
  svg.selectAll('*').remove()
  const W = document.getElementById('timeline-svg').clientWidth || 800
  const H = 220
  const ml = 20, mr = 20, mt = 40, mb = 60
  const w = W - ml - mr
  svg.attr('height', H + mt + mb)
  const g = svg.append('g').attr('transform', `translate(${ml},${mt})`)
  const x = d3.scalePoint().domain(events.map((_, i) => i)).range([0, w]).padding(.4)
  g.append('line').attr('x1', 0).attr('x2', w).attr('y1', H / 2).attr('y2', H / 2).attr('stroke', 'var(--border-mid)').attr('stroke-width', 1.5)
  const node = g.selectAll('.ev').data(events).join('g').attr('transform', (_, i) => `translate(${x(i)},${H / 2})`).style('cursor', 'pointer')
  node.append('line').attr('y1', (_, i) => i % 2 === 0 ? -14 : 14).attr('y2', 0).attr('stroke', 'var(--border-mid)').attr('stroke-width', .8)
  node.append('circle').attr('r', d => SIG_R[d.significance] ?? 6).attr('fill', d => PARTY_COLOUR[d.party] ?? '#78786d').attr('fill-opacity', .85).attr('stroke', 'var(--bg)').attr('stroke-width', 1.5)
  node.append('text').attr('y', (_, i) => i % 2 === 0 ? -22 : 22).attr('text-anchor', 'middle').attr('font-size', 10).attr('fill', 'var(--text2)').attr('dy', (_, i) => i % 2 === 0 ? 0 : '1em').text(d => d.label.length > 22 ? d.label.slice(0, 22) + '…' : d.label)
  node.append('text').attr('y', (_, i) => i % 2 === 0 ? -32 : 36).attr('text-anchor', 'middle').attr('font-size', 9).attr('fill', 'var(--text3)').text(d => d.date)
  const tooltip = document.getElementById('tl-tooltip')
  node.on('mouseover', (ev, d) => {
    tooltip.style.opacity = '1'
    tooltip.innerHTML = `<strong>${d.label}</strong><br>${d.date}<br><em>${d.party}</em>`
    tooltip.style.left = (ev.offsetX + 12) + 'px'
    tooltip.style.top = (ev.offsetY - 10) + 'px'
  }).on('mousemove', ev => {
    tooltip.style.left = (ev.offsetX + 12) + 'px'
    tooltip.style.top = (ev.offsetY - 10) + 'px'
  }).on('mouseleave', () => { tooltip.style.opacity = '0' })
  document.getElementById('timeline-legend').innerHTML = Object.entries(PARTY_COLOUR).map(([p, c]) => `<span style="display:flex;align-items:center;gap:4px"><span style="width:10px;height:10px;border-radius:50%;background:${c};display:inline-block"></span>${p}</span>`).join('')
  document.getElementById('timeline-list').innerHTML = events.map(ev => `<div style="display:flex;gap:8px;align-items:flex-start;font-size:.73rem;padding:4px 0;border-bottom:.5px solid var(--border)"><span style="width:8px;height:8px;border-radius:50%;background:${PARTY_COLOUR[ev.party] ?? '#78786d'};flex-shrink:0;margin-top:3px"></span><span style="font-weight:500;color:var(--text)">${ev.label}</span><span style="color:var(--text3);font-family:var(--font-mono);font-size:.68rem;margin-left:auto;white-space:nowrap">${ev.date}</span></div>`).join('')
}

window.renderGraph = function () {
  const matter = store.activeMatter()
  if (!matter?.analysis?.facts?.length) return
  const a = matter.analysis
  const nodes = [{ id: 'Plaintiff', type: 'party' }, { id: 'Defendant', type: 'party' }]
  const links = []
  a.facts.forEach(f => {
    const nid = `F${f.id}`
    nodes.push({ id: nid, type: 'fact', status: f.status, label: f.fact })
    if (f.pleadedBy === 'Plaintiff' || f.pleadedBy === 'Both') links.push({ source: 'Plaintiff', target: nid, type: f.status })
    if (f.pleadedBy === 'Defendant' || f.pleadedBy === 'Both') links.push({ source: 'Defendant', target: nid, type: f.status })
    f.evidence.slice(0, 2).forEach((ev, i) => {
      const eid = `E${f.id}-${i}`
      nodes.push({ id: eid, type: 'evidence', evType: ev.type })
      links.push({ source: nid, target: eid, type: 'evidence' })
    })
  })
  const el = document.getElementById('graph-svg')
  const W = el.clientWidth || 700
  const H = 480
  const svg = d3.select(el).attr('height', H)
  svg.selectAll('*').remove()
  const linkColour = t => t === 'Disputed' ? '#b02020' : t === 'Agreed' ? '#1a7a42' : t === 'Unclear' ? '#8a5a00' : 'var(--border-mid)'
  const nodeColour = n => n.type === 'party' ? 'var(--accent)' : n.type === 'evidence' ? '#5040c0' : linkColour(n.status)
  const nodeR = n => n.type === 'party' ? 16 : n.type === 'evidence' ? 5 : 10
  const sim = d3.forceSimulation(nodes).force('link', d3.forceLink(links).id(d => d.id).distance(80)).force('charge', d3.forceManyBody().strength(-180)).force('center', d3.forceCenter(W / 2, H / 2)).force('collision', d3.forceCollide(20))
  const link = svg.append('g').selectAll('line').data(links).join('line').attr('class', 'link').attr('stroke', d => linkColour(d.type)).attr('stroke-width', d => d.type === 'evidence' ? .8 : 1.5).attr('stroke-dasharray', d => d.type === 'Disputed' ? '4,3' : 'none').attr('stroke-opacity', d => d.type === 'evidence' ? .4 : .7)
  const nodeG = svg.append('g').selectAll('g').data(nodes).join('g').attr('class', 'node').call(d3.drag().on('start', (ev, d) => { if (!ev.active) sim.alphaTarget(.3).restart(); d.fx = d.x; d.fy = d.y }).on('drag', (ev, d) => { d.fx = ev.x; d.fy = ev.y }).on('end', (ev, d) => { if (!ev.active) sim.alphaTarget(0); d.fx = null; d.fy = null }))
  nodeG.append('circle').attr('r', nodeR).attr('fill', nodeColour).attr('fill-opacity', d => d.type === 'evidence' ? .5 : .85).attr('stroke', 'var(--bg)').attr('stroke-width', 1.5)
  nodeG.filter(d => d.type === 'party').append('text').attr('text-anchor', 'middle').attr('dy', '.35em').attr('font-size', 10).attr('fill', 'var(--bg)').text(d => d.id)
  nodeG.filter(d => d.type === 'fact').append('text').attr('text-anchor', 'middle').attr('dy', '2.2em').attr('font-size', 8).attr('fill', 'var(--text2)').text(d => { const f = a.facts.find(f => `F${f.id}` === d.id); return f ? f.fact.slice(0, 22) + (f.fact.length > 22 ? '…' : '') : '' })
  sim.on('tick', () => { link.attr('x1', d => d.source.x).attr('y1', d => d.source.y).attr('x2', d => d.target.x).attr('y2', d => d.target.y); nodeG.attr('transform', d => `translate(${d.x ?? 0},${d.y ?? 0})`) })
  document.getElementById('graph-legend').innerHTML = [['Party', 'var(--accent)'], ['Disputed', '#b02020'], ['Agreed', '#1a7a42'], ['Unclear', '#8a5a00'], ['Evidence', '#5040c0']].map(([l, c]) => `<span style="display:flex;align-items:center;gap:4px"><span style="width:10px;height:10px;border-radius:50%;background:${c};display:inline-block"></span>${l}</span>`).join('')
}

function renderMissing(a) {
  const el = document.getElementById('missing-content')
  if (!a.missingFacts?.length) { el.innerHTML = '<div class="empty">No gaps identified.</div>'; return }
  el.innerHTML = a.missingFacts.map(m => `<div class="gap-item"><span style="color:var(--amber-text);font-weight:700;flex-shrink:0">!</span><div><div style="font-size:.82rem;font-weight:500;color:var(--text)">${m.gap}</div><div style="font-size:.73rem;color:var(--text2);margin-top:2px;line-height:1.5">${m.significance}</div></div></div>`).join('')
}

function renderPrecedent(gaps) {
  const el = document.getElementById('precedent-content')
  if (!gaps?.length) { el.innerHTML = '<div class="empty">No precedent gaps identified.</div>'; return }
  el.innerHTML = gaps.map(g => `<div class="prec-item"><div style="font-size:.82rem;font-weight:500;color:var(--text)">${g.issue}</div><div style="font-size:.73rem;color:var(--text2);margin-top:3px;line-height:1.5">${g.note}</div></div>`).join('')
}

window.refreshPrecedent = async () => {
  const matter = store.activeMatter()
  if (!matter?.matterContext) { store.setStatus('Run analysis first.'); return }
  try {
    const gaps = await generatePrecedentGaps(store.getState().apiKey, matter.matterContext, (s, m) => store.setStatus(s, m))
    renderPrecedent(gaps)
  } catch (e) { store.setStatus('Error: ' + e.message) }
}

window.crossExFact = () => {
  if (!selectedFact) return
  document.getElementById('cx-fact-select').value = selectedFact.id
  document.getElementById('cx-selected').textContent = selectedFact.fact
  document.getElementById('cx-selected').style.display = 'block'
  switchTab('crossex')
}

window.askAboutFact = () => {
  if (!selectedFact) return
  document.getElementById('chat-input').value = `Tell me more about this fact and its strategic significance: "${selectedFact.fact}"`
  switchTab('chat')
}

window.genCrossEx = async () => {
  const matter = store.activeMatter()
  if (!matter?.analysis) { store.setStatus('Run analysis first.'); return }
  const factId = parseInt(document.getElementById('cx-fact-select').value)
  const fact = matter.analysis.facts.find(f => f.id === factId)
  if (!fact) return
  document.getElementById('cx-selected').textContent = fact.fact
  document.getElementById('cx-selected').style.display = 'block'
  document.getElementById('cx-output').innerHTML = '<div style="font-size:.78rem;color:var(--text3);font-style:italic;padding:.5rem 0">Generating…</div>'
  try {
    const qs = await generateCrossExam(store.getState().apiKey, fact.fact, matter.matterContext, (s, m) => store.setStatus(s, m))
    document.getElementById('cx-output').innerHTML = qs.map((q, i) => `<div style="padding:10px 14px;background:var(--bg2);border-radius:var(--r);font-size:.8rem;line-height:1.5;border-left:2px solid var(--accent);margin-bottom:.4rem"><span style="font-family:var(--font-mono);font-size:.68rem;color:var(--text3);margin-right:6px">Q${i + 1}</span>${q}</div>`).join('')
  } catch (e) { store.setStatus('Error: ' + e.message) }
}

window.genDraft = async type => {
  const matter = store.activeMatter()
  if (!matter?.matterContext) { store.setStatus('Run analysis first.'); return }
  document.querySelectorAll('#draft-btns .btn-pill').forEach(b => b.classList.remove('active'))
  if (window.event?.target) window.event.target.classList.add('active')
  document.getElementById('draft-output').style.display = 'none'
  try {
    currentDraft = await generateDraftLetter(store.getState().apiKey, type, matter.matterContext, (s, m) => store.setStatus(s, m))
    document.getElementById('draft-text').textContent = currentDraft
    document.getElementById('draft-output').style.display = 'block'
    store.setStatus('Draft complete.')
  } catch (e) { store.setStatus('Error: ' + e.message) }
}

window.copyDraft = async () => {
  if (!currentDraft) return
  await navigator.clipboard.writeText(currentDraft)
  const btn = window.event?.target
  if (!btn) return
  btn.textContent = 'Copied!'
  setTimeout(() => btn.textContent = 'Copy to clipboard', 2000)
}

function renderDocumentsTab(matter) {
  const docs = matter?.documents?.length ? matter.documents : currentPendingOrMatterDocs()
  const summaryEl = document.getElementById('doc-review-summary')
  const listEl = document.getElementById('doc-list')
  const detailEl = document.getElementById('doc-detail')
  if (!docs.length) {
    summaryEl.innerHTML = '<div class="empty" style="padding:1.25rem">Upload source materials to build the document queue.</div>'
    listEl.innerHTML = ''
    detailEl.innerHTML = '<div class="empty">Select a document to inspect its extracted preview and AI notes.</div>'
    return
  }
  const reviewed = docs.filter(d => d.reviewed).length
  const filteredDocs = docs.filter(doc => {
    const matchesFilter = docFilter === 'all' || (docFilter === 'reviewed' ? doc.reviewed : doc.slot === docFilter)
    const q = docSearch.trim().toLowerCase()
    const matchesSearch = !q || [doc.name, doc.preview, doc.text, doc.slot].join(' ').toLowerCase().includes(q)
    return matchesFilter && matchesSearch
  })
  summaryEl.innerHTML = `<div class="review-summary"><div><div class="overview-kicker">Review progress</div><div class="overview-big">${reviewed}/${docs.length}</div></div><div style="flex:1"><div class="progress-track"><div class="progress-fill" style="width:${docs.length ? (reviewed / docs.length) * 100 : 0}%"></div></div><div style="font-size:.72rem;color:var(--text2);margin-top:.45rem">Parsed locally on upload. Search and filter the queue as you inspect each item.</div></div></div>
    <div class="doc-toolbar"><input class="inp" id="doc-search" placeholder="Search this matter's documents…" value="${escapeHtml(docSearch)}" style="margin:0"/><div class="segmented">${['all','pleadings','defence','docs','reviewed'].map(filter => `<button class="btn btn-pill ${docFilter === filter ? 'active' : ''}" onclick="setDocFilter('${filter}')">${filter === 'all' ? 'All' : filter}</button>`).join('')}</div></div>`
  const searchEl = document.getElementById('doc-search')
  if (searchEl) searchEl.oninput = e => { docSearch = e.target.value; renderDocumentsTab(store.activeMatter()) }
  listEl.innerHTML = filteredDocs.length ? filteredDocs.map(doc => `<button class="doc-row ${activeDocumentId === doc.id ? 'active' : ''}" onclick="openDocument('${doc.id}')"><div><div style="font-weight:500;color:var(--text)">${doc.name}</div><div style="font-size:.68rem;color:var(--text3)">${doc.wordCount} words · ${doc.slot}</div></div><div style="display:flex;gap:6px;align-items:center"><span class="badge ${doc.reviewed ? 'b-agreed' : 'b-unclear'}">${doc.reviewed ? 'Reviewed' : 'Pending'}</span></div></button>`).join('') : '<div class="empty">No documents match the current filter.</div>'
  const usableDocs = filteredDocs.length ? filteredDocs : docs
  if (!activeDocumentId || !usableDocs.find(d => d.id === activeDocumentId)) activeDocumentId = usableDocs[0].id
  renderDocumentDetail(usableDocs.find(d => d.id === activeDocumentId), matter)
}

window.setDocFilter = filter => {
  docFilter = filter
  renderDocumentsTab(store.activeMatter())
}

function renderDocumentDetail(doc, matter) {
  const detailEl = document.getElementById('doc-detail')
  if (!doc) {
    detailEl.innerHTML = '<div class="empty">Select a document to inspect its extracted preview and AI notes.</div>'
    return
  }
  const relatedFacts = findRelevantExcerpts([doc], (matter?.analysis?.facts ?? []).map(f => f.fact).join(' '), 4)
  const matchingFacts = (matter?.analysis?.facts ?? []).filter(f => findRelevantExcerpts([doc], f.fact, 1).length)
  const bestDocMatches = findBestDocMatches(matter?.documents ?? [], doc.name + ' ' + doc.preview, 4).filter(x => x.id !== doc.id)
  detailEl.innerHTML = `<div class="card"><div style="display:flex;justify-content:space-between;gap:1rem;align-items:flex-start"><div><div class="overview-kicker">Document preview</div><h3 style="font-family:var(--font-d);font-weight:500;font-size:1.05rem">${doc.name}</h3></div><button class="btn" onclick="toggleDocumentReviewed('${doc.id}')">${doc.reviewed ? 'Mark unreviewed' : 'Mark reviewed'}</button></div><div style="display:flex;gap:6px;flex-wrap:wrap;margin:.75rem 0 1rem"><span class="badge">${doc.slot}</span><span class="badge">${doc.status}</span><span class="badge">${doc.wordCount} words</span><span class="badge">${doc.charCount} chars</span></div><div class="doc-preview">${escapeHtml(doc.preview || doc.text.slice(0, 1200) || 'No text extracted.')}</div><div style="margin-top:1rem"><div class="overview-kicker">AI explanation panel</div><div style="font-size:.78rem;color:var(--text2);line-height:1.6;margin-top:.35rem">This document is currently linked to ${matchingFacts.length} extracted facts. Use it as an anchor when validating chronology, admissions, and any disputed factual narrative.</div></div>${relatedFacts.length ? `<div style="margin-top:.8rem"><div class="overview-kicker">Best matching excerpts</div><div style="display:flex;flex-direction:column;gap:.45rem;margin-top:.45rem">${relatedFacts.map(f => `<div class="excerpt-hit"><div style="font-size:.74rem;color:var(--text)">${escapeHtml(f.excerpt.slice(0, 260))}${f.excerpt.length > 260 ? '…' : ''}</div></div>`).join('')}</div></div>` : ''}${matchingFacts.length ? `<div style="margin-top:.8rem"><div class="overview-kicker">Related extracted facts</div><ul style="margin-top:.4rem;padding-left:1rem">${matchingFacts.slice(0,4).map(f => `<li style="font-size:.78rem;color:var(--text);margin-bottom:.35rem">[${f.id}] ${escapeHtml(f.fact.slice(0, 140))}</li>`).join('')}</ul></div>` : ''}${bestDocMatches.length ? `<div style="margin-top:.8rem"><div class="overview-kicker">Nearby documents</div><div style="display:flex;flex-wrap:wrap;gap:.45rem;margin-top:.45rem">${bestDocMatches.map(match => `<button class="btn" onclick="openDocument('${match.id}')">${escapeHtml(match.name)} ↗</button>`).join('')}</div></div>` : ''}</div>`
}

function renderWorkbench(matter, searchValue = null) {
  if (searchValue !== null) docSearch = searchValue
  const issuesEl = document.getElementById('workbench-issues')
  const diagEl = document.getElementById('workbench-diagnostics')
  const resultsEl = document.getElementById('workbench-results')
  const feedEl = document.getElementById('activity-feed')
  if (!issuesEl || !diagEl || !resultsEl || !feedEl) return
  if (!matter) {
    issuesEl.innerHTML = diagEl.innerHTML = resultsEl.innerHTML = feedEl.innerHTML = '<div class="empty">Create or open a matter to populate the workbench.</div>'
    return
  }
  const docs = matter.documents ?? []
  const issueBuckets = buildIssueBuckets(docs)
  const slotBreakdown = buildSlotBreakdown(docs)
  issuesEl.innerHTML = issueBuckets.length ? issueBuckets.map(issue => `<div class="heat-row"><span>${issue.label}</span><div class="heat-track"><div class="heat-fill" style="width:${Math.min(100, issue.count * 8)}%"></div></div><strong>${issue.count}</strong></div>`).join('') : '<div class="empty">Upload documents to compute issue signals.</div>'
  const linkedFacts = matter.analysis ? linkFactsToDocuments(matter.analysis.facts, docs).filter(x => x.matches.length).length : 0
  diagEl.innerHTML = `<div class="diag-grid"><div class="diag-card"><span>Total docs</span><strong>${docs.length}</strong></div><div class="diag-card"><span>Pleadings</span><strong>${slotBreakdown.pleadings || 0}</strong></div><div class="diag-card"><span>Defence</span><strong>${slotBreakdown.defence || 0}</strong></div><div class="diag-card"><span>Collection</span><strong>${slotBreakdown.docs || 0}</strong></div><div class="diag-card"><span>Linked facts</span><strong>${linkedFacts}</strong></div><div class="diag-card"><span>Reviewed</span><strong>${docs.filter(d => d.reviewed).length}</strong></div></div>`
  const query = (searchValue !== null ? searchValue : document.getElementById('workbench-search')?.value || '').trim()
  const results = query ? findRelevantExcerpts(docs, query, 8) : []
  resultsEl.innerHTML = query ? (results.length ? results.map(res => `<div class="excerpt-hit"><div style="display:flex;justify-content:space-between;gap:1rem;align-items:center"><div><strong>${escapeHtml(res.docName)}</strong><div style="font-size:.7rem;color:var(--text3)">${res.slot}</div></div><span class="badge">${scoreLabel(res.score)}</span></div><div style="font-size:.76rem;color:var(--text2);margin-top:.45rem">${escapeHtml(res.excerpt.slice(0, 280))}${res.excerpt.length > 280 ? '…' : ''}</div><div style="margin-top:.45rem"><button class="btn" onclick="openDocument('${res.docId}');switchTab('documents')">Open source doc ↗</button></div></div>`).join('') : '<div class="empty">No matching excerpts found.</div>') : '<div class="empty">Search the matter record to surface matching source excerpts.</div>'
  const feed = getActivityFeed(matter)
  feedEl.innerHTML = feed.length ? feed.map(item => `<div class="feed-item"><div><strong>${escapeHtml(item.label)}</strong><div style="font-size:.72rem;color:var(--text2)">${escapeHtml(item.meta)}</div></div><time>${formatTs(item.ts)}</time></div>`).join('') : '<div class="empty">No activity recorded yet.</div>'
}

function renderReviewSummary() {
  const matter = store.activeMatter()
  const docs = matter?.documents ?? []
  const reviewed = docs.filter(d => d.reviewed).length
  document.getElementById('briefing-review-inline').textContent = docs.length ? `Review queue: ${reviewed}/${docs.length} documents reviewed.` : 'No uploaded documents attached to this matter yet.'
}

window.openDocument = docId => {
  activeDocumentId = docId
  renderDocumentsTab(store.activeMatter())
}

window.toggleDocumentReviewed = docId => {
  const matter = store.activeMatter()
  if (!matter) return
  store.toggleDocumentReviewed(matter.id, docId)
  renderDocumentsTab(store.activeMatter())
  renderOverviewCards()
  renderReviewSummary()
  renderWorkbench(store.activeMatter())
}

window.sendQuick = text => {
  document.getElementById('chat-input').value = text
  sendChat()
}

window.sendChat = async () => {
  const input = document.getElementById('chat-input')
  const msg = input.value.trim()
  if (!msg) return
  input.value = ''
  const matterId = store.getState().activeMatterId
  const matter = store.activeMatter()
  if (!matterId || !matter?.analysis) { appendChatMsg('assistant', 'Please run the matter analysis first so I have context.'); return }
  const history = store.getState().chatHistories[matterId] ?? []
  appendChatMsg('user', msg)
  store.appendChat(matterId, { role: 'user', content: msg, timestamp: Date.now() })
  const thinkEl = appendThinking()
  document.getElementById('chat-send').disabled = true
  try {
    let reply = ''
    const excerpts = findRelevantExcerpts(matter.documents ?? [], msg, 4)
    const citeBlock = excerpts.length ? `\n\nSOURCE EXCERPTS:\n${excerpts.map((ex, i) => `[S${i + 1}] ${ex.docName}: ${ex.excerpt}`).join('\n')}` : ''
    if (store.getState().apiKey) {
      const messages = [...history, { role: 'user', content: msg + citeBlock }].map(m => ({ role: m.role, content: m.content }))
      reply = await groqCall(store.getState().apiKey, { model: MODELS.CHAT, messages, maxTokens: 1000, temperature: 0.4 })
      if (excerpts.length) reply += `\n\nSources: ${excerpts.map((ex, i) => `[S${i + 1}] ${ex.docName}`).join(' · ')}`
    } else {
      reply = generateLocalChatReply(msg, matter)
      if (excerpts.length) reply += `\n\nSources: ${excerpts.map((ex, i) => `[S${i + 1}] ${ex.docName}`).join(' · ')}`
    }
    thinkEl.remove()
    appendChatMsg('assistant', reply)
    store.appendChat(matterId, { role: 'assistant', content: reply, timestamp: Date.now() })
    store.trimChat(matterId)
  } catch (e) {
    thinkEl.remove()
    appendChatMsg('assistant', 'Error: ' + e.message)
  }
  document.getElementById('chat-send').disabled = false
}

function appendChatMsg(role, text) {
  const wrap = document.getElementById('chat-msgs')
  const div = document.createElement('div')
  div.className = 'chat-msg' + (role === 'user' ? ' user' : '')
  div.innerHTML = `<div class="chat-avatar ${role === 'assistant' ? 'ai' : ''}">${role === 'assistant' ? 'AI' : 'You'}</div><div class="chat-bubble" style="white-space:pre-wrap">${text}</div>`
  wrap.appendChild(div)
  wrap.scrollTop = wrap.scrollHeight
  return div
}

function appendThinking() {
  const wrap = document.getElementById('chat-msgs')
  const div = document.createElement('div')
  div.className = 'chat-msg'
  div.innerHTML = `<div class="chat-avatar ai">AI</div><div class="chat-bubble"><span class="thinking-dot"></span><span class="thinking-dot"></span><span class="thinking-dot"></span></div>`
  wrap.appendChild(div)
  wrap.scrollTop = wrap.scrollHeight
  return div
}

function renderStatus(state = store.getState()) {
  document.getElementById('status-bar').textContent = state.status
  const badge = document.getElementById('model-badge')
  if (state.modelBadge) {
    badge.textContent = state.modelBadge
    badge.style.display = 'inline-block'
  } else {
    badge.style.display = 'none'
  }
}

window.doExportCSV = () => {
  const matter = store.activeMatter()
  if (!matter?.analysis) { store.setStatus('No analysis to export.'); return }
  exportCSV(matter.analysis.facts, matter.name)
}
window.doExportJSON = () => {
  const matter = store.activeMatter()
  if (!matter) { store.setStatus('No matter to export.'); return }
  const blob = new Blob([JSON.stringify(matter, null, 2)], { type: 'application/json' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = `${(matter.name || 'matter').replace(/[^a-z0-9]+/gi, '-').toLowerCase()}-v3.json`
  a.click()
  URL.revokeObjectURL(a.href)
}
window.doExportPDF = async () => {
  const matter = store.activeMatter()
  if (!matter?.analysis) { store.setStatus('No analysis to export.'); return }
  await exportPDFReport(matter)
}

function switchTab(name) {
  document.querySelectorAll('.tab-btn').forEach(b => b.classList.toggle('active', b.dataset.tab === name))
  document.querySelectorAll('.tab-panel').forEach(p => p.classList.toggle('active', p.id === 'tab-' + name))
  if (name === 'timeline') renderTimeline()
  if (name === 'graph') renderGraph()
  if (name === 'documents') renderDocumentsTab(store.activeMatter())
  if (name === 'workbench') renderWorkbench(store.activeMatter())
}
window.switchTab = switchTab

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, s => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[s]))
}

window.renderStatus = renderStatus
