/**
 * @param {import('../types/index.js').Fact[]} facts
 * @param {string} matterName
 */
export function exportCSV(facts, matterName) {
  const esc = v => `"${(v ?? '').replace(/"/g, '""')}"`
  const header = 'ID,Fact,Pleaded By,Status,Source,Notes\n'
  const rows = facts.map(f =>
    [f.id, esc(f.fact), esc(f.pleadedBy), esc(f.status), esc(f.source), esc(f.notes)].join(',')
  ).join('\n')
  downloadText(header + rows, `${matterName}-facts.csv`, 'text/csv')
}

/**
 * @param {import('../types/index.js').Matter} matter
 */
export async function exportPDFReport(matter) {
  const { jsPDF } = window.jspdf
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' })
  const analysis = matter.analysis
  const pageW = doc.internal.pageSize.getWidth()
  const margin = 20

  // Header
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(18)
  doc.text('Matter Insight Engine', margin, 22)

  doc.setFont('helvetica', 'normal')
  doc.setFontSize(10)
  doc.setTextColor(120, 120, 110)
  doc.text(`Matter: ${matter.name}`, margin, 30)
  doc.text(`Generated: ${new Date().toLocaleDateString('en-AU', { dateStyle: 'long' })}`, margin, 36)
  doc.text('Machine-assisted draft only. Verify all outputs before relying on them.', margin, 42)
  doc.setDrawColor(200, 200, 190)
  doc.line(margin, 46, pageW - margin, 46)

  // Briefing
  doc.setTextColor(30, 30, 25)
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(12)
  doc.text('Executive Briefing', margin, 54)
  doc.setFont('helvetica', 'normal')
  doc.setFontSize(9)
  const briefLines = doc.splitTextToSize(analysis.briefing, pageW - margin * 2)
  doc.text(briefLines, margin, 61)

  // Metrics
  const metY = 61 + briefLines.length * 5 + 8
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(11)
  doc.text('Case Metrics', margin, metY)

  if (window.jspdf.autotable || doc.autoTable) {
    const autoTable = doc.autoTable ? doc.autoTable.bind(doc) : window.jspdf.autotable
    autoTable({
      startY: metY + 4,
      head: [['Metric', 'Value']],
      body: [
        ['Total facts', String(analysis.facts.length)],
        ['Disputed', String(analysis.facts.filter(f => f.status === 'Disputed').length)],
        ['Agreed', String(analysis.facts.filter(f => f.status === 'Agreed').length)],
        ['Gaps identified', String(analysis.missingFacts.length)],
        ['Plaintiff posture', `${analysis.plaintiffScore.overall}/100`],
        ['Defendant posture', `${analysis.defendantScore.overall}/100`],
      ],
      margin: { left: margin, right: margin },
      styles: { fontSize: 8, cellPadding: 2.5 },
      headStyles: { fillColor: [30, 30, 25], textColor: 255 },
      alternateRowStyles: { fillColor: [248, 248, 245] },
    })

    // Fact matrix page
    doc.addPage()
    doc.setFont('helvetica', 'bold')
    doc.setFontSize(13)
    doc.text('Fact Matrix', margin, 22)
    autoTable({
      startY: 28,
      head: [['#', 'Fact', 'Pleaded by', 'Status', 'Source']],
      body: analysis.facts.map(f => [f.id, f.fact, f.pleadedBy, f.status, f.source ?? '']),
      margin: { left: margin, right: margin },
      styles: { fontSize: 7.5, cellPadding: 2.5, overflow: 'linebreak' },
      headStyles: { fillColor: [30, 30, 25], textColor: 255 },
      columnStyles: { 0: { cellWidth: 8 }, 2: { cellWidth: 22 }, 3: { cellWidth: 20 }, 4: { cellWidth: 28 } },
    })

    // Missing facts page
    doc.addPage()
    doc.setFont('helvetica', 'bold')
    doc.setFontSize(13)
    doc.text('Evidence Gaps', margin, 22)
    autoTable({
      startY: 28,
      head: [['Gap', 'Significance']],
      body: analysis.missingFacts.map(m => [m.gap, m.significance]),
      margin: { left: margin, right: margin },
      styles: { fontSize: 8, cellPadding: 2.5, overflow: 'linebreak' },
      headStyles: { fillColor: [138, 90, 0], textColor: 255 },
      alternateRowStyles: { fillColor: [253, 243, 224] },
    })
  }

  // Defensibility
  doc.addPage()
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(12)
  doc.text('Defensibility Assessment', margin, 22)
  doc.setFont('helvetica', 'normal')
  doc.setFontSize(9)
  const defLines = doc.splitTextToSize(analysis.defensibility, pageW - margin * 2)
  doc.text(defLines, margin, 30)

  // Footer
  const total = doc.getNumberOfPages()
  for (let i = 1; i <= total; i++) {
    doc.setPage(i)
    doc.setFontSize(7)
    doc.setTextColor(160, 160, 150)
    doc.text(
      `Matter Insight Engine  •  ${matter.name}  •  Page ${i} of ${total}`,
      margin,
      doc.internal.pageSize.getHeight() - 10
    )
  }

  doc.save(`${matter.name}-report.pdf`)
}

function downloadText(content, filename, mimeType) {
  const blob = new Blob([content], { type: mimeType })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url; a.download = filename; a.click()
  URL.revokeObjectURL(url)
}
