export interface ReportTableColumn {
  header: string
  weight: number
  align?: "left" | "center" | "right"
}

export interface ReportTablePdfOptions {
  title: string
  subtitle?: string
  meta?: string[]
  columns: ReportTableColumn[]
  rows: string[][]
  filename: string
}

export function buildReportTablePdfFilename(title: string, scope: string) {
  const sanitize = (value: string) =>
    value
      .replace(/[\\/:*?"<>|]+/g, "-")
      .replace(/\s+/g, " ")
      .trim()

  const today = new Date().toISOString().slice(0, 10)
  return `${sanitize(title) || "Report"} - ${sanitize(scope) || "All Folders"} - ${today}.pdf`
}

export async function downloadReportTablePdf({
  title,
  subtitle,
  meta = [],
  columns,
  rows,
  filename,
}: ReportTablePdfOptions) {
  const { jsPDF } = await import("jspdf")

  const doc = new jsPDF({
    orientation: "landscape",
    unit: "pt",
    format: "a4",
    compress: true,
  })

  const pageWidth = doc.internal.pageSize.getWidth()
  const pageHeight = doc.internal.pageSize.getHeight()
  const margin = 36
  const contentWidth = pageWidth - margin * 2
  const bottomLimit = pageHeight - margin

  const totalWeight = columns.reduce((acc, column) => acc + column.weight, 0)
  const columnWidths = columns.map((column) => (column.weight / totalWeight) * contentWidth)
  const columnX = columnWidths.map((_, index) =>
    margin + columnWidths.slice(0, index).reduce((acc, width) => acc + width, 0)
  )

  const paddingX = 6
  const paddingY = 5
  const fontSize = 9
  const lineHeight = 12

  const drawTableHeader = (y: number) => {
    doc.setFont("helvetica", "bold")
    doc.setFontSize(fontSize)
    const cellLines: string[][] = columns.map((column, index) =>
      doc.splitTextToSize(column.header, columnWidths[index] - paddingX * 2)
    )
    const lineCount = Math.max(1, ...cellLines.map((lines) => lines.length))
    const height = lineCount * lineHeight + paddingY * 2

    doc.setFillColor(241, 245, 249)
    doc.rect(margin, y, contentWidth, height, "F")
    doc.setTextColor(15, 23, 42)

    cellLines.forEach((lines, index) => {
      const align = columns[index].align ?? "left"
      const x =
        align === "right"
          ? columnX[index] + columnWidths[index] - paddingX
          : align === "center"
            ? columnX[index] + columnWidths[index] / 2
            : columnX[index] + paddingX

      lines.forEach((line, lineIndex) => {
        doc.text(line, x, y + paddingY + fontSize + lineIndex * lineHeight, { align })
      })
    })

    doc.setDrawColor(203, 213, 225)
    doc.line(margin, y + height, margin + contentWidth, y + height)
    return y + height
  }

  doc.setFont("helvetica", "bold")
  doc.setFontSize(16)
  doc.setTextColor(15, 23, 42)
  doc.text(title, margin, margin + 4)

  let cursorY = margin + 24
  doc.setFont("helvetica", "normal")
  if (subtitle) {
    doc.setFontSize(10)
    doc.setTextColor(100, 116, 139)
    doc.text(subtitle, margin, cursorY)
    cursorY += 14
  }
  if (meta.length > 0) {
    doc.setFontSize(9)
    doc.setTextColor(100, 116, 139)
    doc.text(meta.join("  |  "), margin, cursorY)
    cursorY += 12
  }

  cursorY = drawTableHeader(cursorY + 10)

  if (rows.length === 0) {
    doc.setFont("helvetica", "normal")
    doc.setFontSize(fontSize)
    doc.setTextColor(100, 116, 139)
    doc.text("No results found", margin + paddingX, cursorY + paddingY + fontSize)
    doc.save(filename)
    return
  }

  rows.forEach((row, rowIndex) => {
    doc.setFont("helvetica", "normal")
    doc.setFontSize(fontSize)
    const cellLines: string[][] = columns.map((column, index) =>
      doc.splitTextToSize(String(row[index] ?? ""), columnWidths[index] - paddingX * 2)
    )
    const lineCount = Math.max(1, ...cellLines.map((lines) => lines.length))
    const rowHeight = lineCount * lineHeight + paddingY * 2

    if (cursorY + rowHeight > bottomLimit) {
      doc.addPage()
      cursorY = drawTableHeader(margin)
      doc.setFont("helvetica", "normal")
      doc.setFontSize(fontSize)
    }

    if (rowIndex % 2 === 1) {
      doc.setFillColor(248, 250, 252)
      doc.rect(margin, cursorY, contentWidth, rowHeight, "F")
    }

    doc.setTextColor(30, 41, 59)
    cellLines.forEach((lines, index) => {
      const align = columns[index].align ?? "left"
      const x =
        align === "right"
          ? columnX[index] + columnWidths[index] - paddingX
          : align === "center"
            ? columnX[index] + columnWidths[index] / 2
            : columnX[index] + paddingX

      lines.forEach((line, lineIndex) => {
        doc.text(line, x, cursorY + paddingY + fontSize + lineIndex * lineHeight, { align })
      })
    })

    doc.setDrawColor(226, 232, 240)
    doc.line(margin, cursorY + rowHeight, margin + contentWidth, cursorY + rowHeight)
    cursorY += rowHeight
  })

  doc.save(filename)
}
