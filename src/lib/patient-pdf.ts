import pdfMake from 'pdfmake/build/pdfmake';
import type { Content, ContentText, TDocumentDefinitions } from 'pdfmake/interfaces';
import { dateLabel, type ReportScope } from './patient-history';
import { referenceHeading, type VitalReport, type VitalRow } from './vital-signs';

const fonts = {
  Record: ['noto-sans-latin-400-normal.woff','noto-sans-latin-700-normal.woff'],
  Bengali: ['noto-sans-bengali-bengali-400-normal.woff'],
  Hindi: ['noto-sans-devanagari-devanagari-400-normal.woff'],
};
function dataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('File read failed'));
    reader.onload = () => resolve(String(reader.result));
    reader.readAsDataURL(blob);
  });
}
let loadedFonts: Promise<void> | undefined;
async function letterhead() {
  const response = await fetch('/amar-wordmark.png');
  if (!response.ok) return { text: 'AMAR+', bold: true, fontSize: 21, color: '#113439' };
  return { image: await dataUrl(await response.blob()), width: 104 };
}
const rule = (color = '#c9dedd', weight = 0.7): Content => ({
  canvas: [{ type: 'line', x1: 0, y1: 0, x2: 515, y2: 0, lineWidth: weight, lineColor: color }],
});
async function loadFonts() {
  const files = await Promise.all(Object.values(fonts).flat().map(async name => {
    const response = await fetch('/report-fonts/' + name);
    if (!response.ok) throw new Error('Report font unavailable');
    return [name, (await dataUrl(await response.blob())).split(',')[1]];
  }));
  pdfMake.addVirtualFileSystem(Object.fromEntries(files));
  pdfMake.addFonts(Object.fromEntries(Object.entries(fonts).map(([family,[normal,bold]]) =>
    [family,{ normal, bold: bold ?? normal, italics: normal, bolditalics: bold ?? normal }])));
}
// PDFKit shapes each script run with the corresponding locally bundled Noto face.
function words(value: string): ContentText[] {
  const parts = value.match(/[\u0980-\u09ff][\u0980-\u09ff\u200c\u200d]*|[\u0900-\u097f][\u0900-\u097f\u200c\u200d]*|[^\u0900-\u09ff]+/gu) ?? [];
  return parts.map(part => ({ text: part, font: /[\u0980-\u09ff]/u.test(part[0]) ? 'Bengali' : /[\u0900-\u097f]/u.test(part[0]) ? 'Hindi' : 'Record' }));
}
const paragraph = (value: string): ContentText => ({ text: words(value) });
const ink = '#163639', teal = '#006a64', muted = '#465e62';
const rowLayout = {
  hLineWidth: (i: number) => i === 0 ? 0 : 0.45, hLineColor: () => '#d2e1df',
  vLineWidth: () => 0, paddingLeft: () => 8, paddingRight: () => 8,
  paddingTop: () => 3, paddingBottom: () => 3,
};
function results(rows: VitalRow[], section: string, age: number | null): Content {
  return {
    table: {
      headerRows: 1, keepWithHeaderRows: 1, dontBreakRows: true, widths: [184, 106, '*'],
      body: [
        [section, 'Your result', referenceHeading(age)].map((title) => ({
          text: title, color: teal, fontSize: 10, bold: true, fillColor: '#e2f4f1', margin: [0, 2, 0, 2],
        })),
        ...rows.map(row => [
          { stack: [
            { text: row.label.replace('SpO₂', 'SpO2'), bold: true, fontSize: 10.5, color: ink },
            ...(row.note ? [{ text: row.note, fontSize: 8.5, color: muted }] : []),
          ] },
          { text: [{ text: row.value, fontSize: 12, bold: true, color: ink },
            { text: (row.unit === '%' || !row.unit ? '' : ' ') + row.unit, fontSize: 9, color: muted }],
            margin: [0, row.note ? 3 : 0, 0, 0] },
          { text: row.reference, fontSize: 9.5, color: muted, margin: [0, row.note ? 4 : 1, 0, 0] },
        ] as Content[]),
      ],
    },
    layout: rowLayout, margin: [0, 6, 0, 0],
  };
}

export async function downloadReport(report: VitalReport, scope: ReportScope) {
  loadedFonts ??= loadFonts().catch(error => { loadedFonts = undefined; throw error; });
  const [logo] = await Promise.all([letterhead(), loadedFonts]);
  const { patient, captures, preview } = report;
  const identity = [patient.age === null ? null : patient.age + ' years',
    patient.sex !== 'Not entered' && patient.sex].filter(Boolean).join('  ·  ');
  const patientId = patient.displayId ?? patient.id;
  const title = scope === 'latest' ? 'Latest visit' : 'All visits';
  const content: Content[] = [];
  if (!captures.length) content.push({
    text: 'No vital signs are available for this report.', color: muted, fontSize: 12, margin: [0, 24],
  });
  for (const [index, c] of captures.entries()) {
    // The fixed set of vital signs fits one A4 page. Partial captures may
    // share a page, keeping each set with its own time and calculations.
    const block: Content[] = [{
      columns: [
        { width: '*', text: dateLabel(c.capturedAt), fontSize: 11, color: ink, bold: true },
        { width: 'auto', text: captures.length > 1 ? 'Reading ' + (index + 1) + ' of ' + captures.length : 'Time of measurement',
          color: muted, fontSize: 9 },
      ], margin: [0, 8, 0, 1],
    }];
    if (c.measured.length) block.push(results(c.measured, 'Measured vital signs', patient.age));
    if (c.calculated.length) block.push({ stack: [results(c.calculated, 'Calculated results', patient.age)], margin: [0, 6, 0, 0] });
    content.push({ stack: block, unbreakable: true, margin: [0, 0, 0, 4] });
  }
  const definition: TDocumentDefinitions = {
    info: { title: 'Vital signs · ' + title, author: 'AMAR Connect' },
    pageSize: 'A4', pageMargins: [40, 129, 40, 56],
    defaultStyle: { font: 'Record', fontSize: 10, color: ink, lineHeight: 1.04 },
    header: {
      margin: [40, 27, 40, 0],
      stack: [
        { columns: [
          { width: 112, stack: [logo], margin: [0, 3, 0, 0] },
          { width: '*', text: 'Connect', color: teal, fontSize: 15, margin: [0, 4, 0, 0] },
          { width: 190, alignment: 'right', stack: [
            { text: 'Vital signs', fontSize: 18, bold: true, color: ink },
            { text: (preview ? 'Fictional sample  ·  ' : '') + title, fontSize: 9, color: teal },
          ] },
        ], margin: [0, 0, 0, 9] },
        rule('#00857e', 1.5),
        { columns: [
          { width: '*', stack: [
            { ...paragraph(patient.name), bold: true, fontSize: patient.name.length > 33 ? 10.5 : 14, color: ink },
            { ...paragraph(identity), fontSize: 9.5, color: muted },
          ] },
          { width: 200, alignment: 'right', stack: [
            { text: 'PATIENT ID', fontSize: 8, color: muted, bold: true, characterSpacing: 0.7 },
            { ...paragraph(patientId), fontSize: 10, bold: true, margin: [0, 4, 0, 0] },
          ] },
        ], columnGap: 10, margin: [0, 9, 0, 8] },
      ],
    },
    footer: (page, total) => ({
      stack: [rule(), { columns: [
        { width: '*', text: 'General ranges are for comparison. Your own range may differ.', fontSize: 9 },
        { width: 'auto', text: 'Page ' + page + ' of ' + total, bold: true },
      ], margin: [0, 8, 0, 0] }], margin: [40, 10, 40, 0], fontSize: 9, color: muted,
    }),
    content,
  };
  await pdfMake.createPdf(definition).download('AMAR-' + patient.id.replace(/[^\w.-]/g, '_') + '-' + scope + '-report.pdf');
}
