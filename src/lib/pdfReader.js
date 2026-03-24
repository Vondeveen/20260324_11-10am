let pdfjsLib = null

async function getPdfJs() {
  if (!pdfjsLib) {
    // Load from CDN — no bundler needed
    await new Promise((resolve, reject) => {
      const script = document.createElement('script')
      script.src = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js'
      script.onload = resolve
      script.onerror = reject
      document.head.appendChild(script)
    })
    pdfjsLib = window['pdfjs-dist/build/pdf']
    if (!pdfjsLib) pdfjsLib = window.pdfjsLib
    pdfjsLib.GlobalWorkerOptions.workerSrc =
      'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js'
  }
  return pdfjsLib
}

/**
 * @param {File} file
 * @returns {Promise<string>}
 */
export async function extractTextFromFile(file) {
  const ext = file.name.split('.').pop()?.toLowerCase()
  if (ext === 'pdf') return extractPDF(file)
  return file.text()
}

async function extractPDF(file) {
  const lib = await getPdfJs()
  const buffer = await file.arrayBuffer()
  const pdf = await lib.getDocument({ data: buffer }).promise
  const pages = []
  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i)
    const content = await page.getTextContent()
    pages.push(content.items.map(s => s.str).join(' '))
  }
  return pages.join('\n')
}
