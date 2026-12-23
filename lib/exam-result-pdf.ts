interface RenderableSection {
  dataUrl: string
  width: number
  height: number
}

export function buildExamResultPdfFilename(attempt: {
  exam_title: string
  student_name: string
}) {
  const sanitize = (value: string) =>
    value
      .replace(/[\\/:*?"<>|]+/g, "-")
      .replace(/\s+/g, " ")
      .trim()

  const exam = sanitize(attempt.exam_title) || "Exam"
  const student = sanitize(attempt.student_name) || "Student"

  return `${exam} - ${student}.pdf`
}

export async function downloadExamResultPdf(element: HTMLElement, filename: string) {
  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([
    import("html2canvas-pro"),
    import("jspdf"),
  ])

  const header = element.querySelector<HTMLElement>('[data-pdf-section="header"]')
  const chunks = Array.from(
    element.querySelectorAll<HTMLElement>('[data-pdf-section="chunk"]')
  )

  const sections: RenderableSection[] = []

  if (header) {
    const rect = header.getBoundingClientRect()
    const canvas = await html2canvas(header, {
      scale: 2,
      backgroundColor: "#ffffff",
      logging: false,
      useCORS: true,
    })
    sections.push({
      dataUrl: canvas.toDataURL("image/jpeg", 0.92),
      width: rect.width,
      height: rect.height,
    })
  }

  for (const chunk of chunks) {
    const chunkRect = chunk.getBoundingClientRect()
    const canvas = await html2canvas(chunk, {
      scale: 2,
      backgroundColor: "#ffffff",
      logging: false,
      useCORS: true,
    })
    const scaleX = canvas.width / chunkRect.width
    const scaleY = canvas.height / chunkRect.height
    const cards = Array.from(
      chunk.querySelectorAll<HTMLElement>('[data-pdf-section="card"]')
    )

    for (const card of cards) {
      const rect = card.getBoundingClientRect()
      const sourceX = Math.max(0, Math.round((rect.left - chunkRect.left) * scaleX))
      const sourceY = Math.max(0, Math.round((rect.top - chunkRect.top) * scaleY))
      const sourceWidth = Math.min(
        canvas.width - sourceX,
        Math.round(rect.width * scaleX)
      )
      const sourceHeight = Math.min(
        canvas.height - sourceY,
        Math.round(rect.height * scaleY)
      )

      const cardCanvas = document.createElement("canvas")
      cardCanvas.width = sourceWidth
      cardCanvas.height = sourceHeight
      const context = cardCanvas.getContext("2d")
      if (!context) continue
      context.drawImage(
        canvas,
        sourceX,
        sourceY,
        sourceWidth,
        sourceHeight,
        0,
        0,
        sourceWidth,
        sourceHeight
      )

      sections.push({
        dataUrl: cardCanvas.toDataURL("image/jpeg", 0.92),
        width: rect.width,
        height: rect.height,
      })
    }
  }

  if (sections.length === 0) return

  const pdf = new jsPDF({
    orientation: "portrait",
    unit: "pt",
    format: "a4",
    compress: true,
  })

  const pageWidth = pdf.internal.pageSize.getWidth()
  const pageHeight = pdf.internal.pageSize.getHeight()
  const margin = 24
  const rootWidth = element.offsetWidth || 512
  const scale = (pageWidth - margin * 2) / rootWidth
  const rootStyles = window.getComputedStyle(element)
  const paddingLeft = (parseFloat(rootStyles.paddingLeft) || 0) * scale
  const paddingRight = (parseFloat(rootStyles.paddingRight) || 0) * scale
  const paddingTop = (parseFloat(rootStyles.paddingTop) || 0) * scale
  const paddingBottom = (parseFloat(rootStyles.paddingBottom) || 0) * scale
  const gap = (parseFloat(rootStyles.rowGap) || 16) * scale
  const contentX = margin + paddingLeft
  const maxWidth = pageWidth - margin * 2 - paddingLeft - paddingRight
  const top = margin + paddingTop
  const bottom = pageHeight - margin - paddingBottom
  const availableHeight = bottom - top

  let cursorY = top

  for (const section of sections) {
    let imageWidth = Math.min(section.width * scale, maxWidth)
    let imageHeight = (section.height * imageWidth) / section.width

    if (imageHeight > availableHeight) {
      const fitScale = availableHeight / imageHeight
      imageHeight = availableHeight
      imageWidth *= fitScale
    }

    if (cursorY + imageHeight > bottom && cursorY > top) {
      pdf.addPage()
      cursorY = top
    }

    pdf.addImage(
      section.dataUrl,
      "JPEG",
      contentX,
      cursorY,
      imageWidth,
      imageHeight
    )
    cursorY += imageHeight + gap
  }

  pdf.save(filename)
}
