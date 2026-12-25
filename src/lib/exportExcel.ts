export type ExcelCellValue = string | number | Date | boolean | null | undefined

export interface ExcelColumnSpec {
  header: string
  width?: number
  format?: string
}

export interface ExcelSheetSpec {
  sheetName: string
  title: string
  periodLabel: string
  hospitalName: string
  columns: readonly ExcelColumnSpec[]
  rows: readonly (readonly ExcelCellValue[])[]
}

/**
 * Lazy-loads write-excel-file/browser ONLY when the user presses Export to Excel.
 */
export async function exportReportToExcel(
  fileName: string,
  sheets: readonly ExcelSheetSpec[],
): Promise<void> {
  const mod = await import('write-excel-file/browser')
  const writeXlsxFile = mod.default

  const safeName = fileName.endsWith('.xlsx') ? fileName : `${fileName}.xlsx`

  const payload = sheets.map((s) => {
    const headerRows = [
      [{ value: s.hospitalName, fontWeight: 'bold' as const }],
      [{ value: s.title, fontWeight: 'bold' as const }],
      [{ value: s.periodLabel }],
      [],
      s.columns.map((c) => ({
        value: c.header,
        fontWeight: 'bold' as const,
      })),
    ]
    const dataRows = s.rows.map((row) =>
      row.map((val, idx) => {
        if (val === null || val === undefined) return { value: '' }
        const fmt = s.columns[idx]?.format
        if (val instanceof Date) {
          return {
            value: val,
            format: fmt ?? 'dd/mm/yyyy',
          }
        }
        if (typeof val === 'number') {
          return {
            value: val,
            format: fmt ?? '#,##0',
          }
        }
        return { value: String(val) }
      }),
    )

    return {
      sheet: s.sheetName.slice(0, 31) || 'Report',
      data: [...headerRows, ...dataRows],
      columns: s.columns.map((c) => ({ width: c.width ?? 18 })),
    }
  })

  await writeXlsxFile(payload).toFile(safeName)
}
