import pdfMake from 'pdfmake/build/pdfmake';
import type { Content, ContentText, TDocumentDefinitions } from 'pdfmake/interfaces';
import { missingTranscript, visitTitle, captureLocation, careMetadata, careTitle, dateLabel, derivedVitalRows, humanize, measurementRows, offsetLabel, operatorLabel, profileFields, reportForScope, type PatientReport, type RecordImage, type ReportScope } from './patient-history';
import { traceGeometry, traceSvg } from './trace';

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
  canvas: [{ type: 'line', x1: 0, y1: 0, x2: 503, y2: 0, lineWidth: weight, lineColor: color }],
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
const paragraph = (value: string, style?: string): ContentText => ({ text: words(value), style });
const meta = (parts: (string | false | null | undefined)[]) => paragraph(parts.filter(Boolean).join('  ·  '), 'meta');
const label = (value: string) => paragraph(value, 'subheading');
const tableLayout = { hLineWidth: () => 0.4, vLineWidth: () => 0, hLineColor: () => '#d5e1e0',
  paddingLeft: () => 5, paddingRight: () => 5, paddingTop: () => 4, paddingBottom: () => 4 };
async function reportImage(image: RecordImage, portrait = false): Promise<Content> {
  try {
    const response = await fetch(image.url, { referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error();
    const bitmap = await createImageBitmap(await response.blob());
    const factor = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * factor)); canvas.height = Math.max(1, Math.round(bitmap.height * factor));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error();
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height); bitmap.close();
    const data = canvas.toDataURL('image/jpeg', 0.9);
    if (portrait) return { image: data, fit: [62, 68], alignment: 'right' };
    return { stack: [paragraph(image.label, 'subheading'), { image: data, fit: [380, 210] },
      meta([operatorLabel(image.operator), image.at !== null && dateLabel(image.at)])], unbreakable: true };
  } catch {
    return { stack: [label(image.label), { text: 'Image could not be embedded. Open the original image reference.', link: new URL(image.url, location.href).href, color: '#006d67' },
      meta([operatorLabel(image.operator), image.at !== null && dateLabel(image.at)])] };
  }
}

export async function downloadReport(report: PatientReport, scope: ReportScope = 'full') {
  loadedFonts ??= loadFonts().catch(error => { loadedFonts = undefined; throw error; });
  await loadedFonts;
  const scoped = reportForScope(report, scope);
  const { patient, visits, preview } = scoped, generated = Date.now();
  const logo = await letterhead();
  const photo = patient.photo ? await reportImage({ url: patient.photo, label: 'Patient photograph', at: null,
    operator: patient.photoOperator }, true) : null;
  const details = profileFields(patient);
  const profile = details.filter(([key]) => !['Patient ID','Age','Sex','Mobile number','Profile notes'].includes(key));
  const profileRows: Content[][] = [];
  for (let i = 0; i < profile.length; i += 2) {
    const [left, right] = profile.slice(i, i + 2);
    profileRows.push([paragraph(left[0], 'key'),paragraph(left[1]),
      right ? paragraph(right[0], 'key') : '', right ? paragraph(right[1]) : '']);
  }
  const content: Content[] = [
    { columns: [
      { width: '*', stack: [
        paragraph(preview ? 'FICTIONAL SAMPLE  /  PATIENT' : 'PATIENT', 'kicker'),
        paragraph(patient.name, 'person'),
        paragraph([patient.age == null ? 'Age unrecorded' : patient.age + ' years', patient.sex, patient.mobile || 'Mobile unrecorded'].join('   ·   ')),
      ] },
      { width: 177, stack: [paragraph('PATIENT ID', 'kicker'), { ...paragraph(patient.displayId ?? patient.id), bold: true, margin: [0,5,0,5] },
        meta([visits.length + (visits.length === 1 ? ' visit' : ' visits'), patient.ward && 'Ward ' + patient.ward])] },
      ...(photo ? [{ width: 70, stack: [photo] }] : []),
    ], columnGap: 12, margin: [0,0,0,13] },
    { table: { widths: [85,'*',85,'*'], body: profileRows }, layout: tableLayout },
  ];
  if (patient.notes) content.push({ ...paragraph(patient.notes, 'meta'), margin: [0,8,0,0] });
  if (scoped.pastPortraits?.length) {
    content.push(label('Previous profile photos'));
    for (const previous of scoped.pastPortraits) content.push(await reportImage(previous));
  }
  if (scoped.profileChanges?.length) {
    content.push(paragraph('Profile changes', 'section'));
    for (const change of scoped.profileChanges) content.push(meta([dateLabel(change.at), operatorLabel(change.operator), change.fields.map(humanize).join(', ')]));
  }
  if (!visits.length) content.push(paragraph('Visit history', 'section'), paragraph('No visits recorded.'));
  for (const [index, visit] of visits.entries()) {
    const session = visit.session;
    const firstText = 'visit-' + index;
    content.push({
      table: { widths: ['*','auto'], body: [[
        { ...paragraph(visitTitle(visit), 'visit'), id: firstText + '-heading', fillColor: '#e1f5f2' },
        { ...paragraph('VISIT  ' + String(visits.length - index).padStart(2,'0'), 'kicker'), fillColor: '#e1f5f2', alignment: 'right' },
      ]] }, margin: [0,16,0,4], layout: 'noBorders',
    }, meta([visit.id && 'Session ' + visit.id, session?.deviceId, session?.mode, session?.endedAt != null && 'Ended ' + dateLabel(session.endedAt)]));
    if (!visit.transcripts.length) content.push({ stack: [{ ...label('Visit transcript'), id: firstText }, paragraph(missingTranscript, 'meta')], unbreakable: true });
    for (const item of visit.transcripts) {
      const transcriptId = item === visit.transcripts[0] ? firstText : 'transcript-' + content.length;
      content.push({ ...label('Visit transcript'), id: transcriptId + '-caption' },
        meta([visit.id && 'Session ' + visit.id, 'Transcript ' + item.id, operatorLabel(item.operator), item.language,
          item.deviceId, item.model, item.version, item.diarization, item.review, item.quality]),
        meta(['Start ' + dateLabel(item.startedAt), item.endedAt != null && 'End ' + dateLabel(item.endedAt),
          item.receivedAt != null && 'Gateway received ' + dateLabel(item.receivedAt), item.uploadedAt != null && 'Uploaded ' + dateLabel(item.uploadedAt)]));
      if (item.fullText) content.push({ ...paragraph(item.fullText), id: transcriptId });
      for (const [i, segment] of item.segments.entries()) {
        const id = i === 0 && !item.fullText ? transcriptId : transcriptId + '-' + i;
        const timing = segment.startMs === null ? 'Time unrecorded' : offsetLabel(segment.startMs) + ' – ' + offsetLabel(segment.endMs);
        content.push({ ...meta([segment.speakerId, timing, segment.quality]), id: id + '-speaker' }, { ...paragraph(segment.text), id });
      }
      if (!item.fullText && !item.segments.length) content.push({ ...paragraph('No transcript text supplied.'), id: transcriptId });
    }
    const careId = 'care-' + index;
    if (visit.care.length) content.push({ ...paragraph('Care notes & decisions', 'section'), id: careId + '-heading' });
    for (const entry of visit.care) {
      const noteId = entry === visit.care[0] ? careId : 'care-note-' + content.length;
      content.push({ ...label(careTitle(entry)), id: noteId + '-caption' },
        meta([dateLabel(entry.at), 'Event ' + entry.id, entry.deviceId]),
        { ...paragraph(entry.text), id: noteId },
        meta([careMetadata(entry), entry.receivedAt != null && 'Gateway received ' + dateLabel(entry.receivedAt), entry.uploadedAt != null && 'Uploaded ' + dateLabel(entry.uploadedAt)]));
    }
    if (!visit.readings.length) content.push(paragraph('No sensor measurements recorded for this visit.', 'meta'));
    for (const [capture, r] of visit.readings.entries()) {
      const captureId = 'capture-' + index + '-' + capture;
      if (!capture) content.push({ ...paragraph('Clinical measurements', 'section'), id: captureId + '-heading' });
      content.push({ ...label('Measurement capture'), id: captureId + '-caption' }, meta([dateLabel(r.capturedAt), operatorLabel(r.operator), r.submissionId ?? r.id, r.deviceId, r.recordingMode]),
        paragraph('Recorded GPS location · ' + captureLocation(r), 'meta'),
        meta(['Gateway received ' + dateLabel(r.receivedAt), 'Uploaded ' + dateLabel(r.uploadedAt), r.radioSession && 'Radio session ' + r.radioSession,
          r.sequence != null && 'Sequence ' + r.sequence]));
      const rows = measurementRows(r);
      if (rows.length) content.push({ fontSize: 8.25, lineHeight: 1.0,
        table: { headerRows: 1, keepWithHeaderRows: 1, widths: [81,103,75,'*'],
        body: [[...['Source','Field','Reading','Quality / source time'].map((s,i) => ({ text: s, ...(!i && { id: captureId }), style: 'th', fillColor: '#e1f5f2' }))],
          ...rows.map(row => [row.sensor,row.label === 'Estimated SpO₂' ? 'Estimated SpO2' : row.label,row.value + (row.unit && row.value !== 'Unavailable' ? ' ' + row.unit : ''),[row.status,row.sourceTime].filter(Boolean).join(' · ')].map(v => paragraph(v)))] },
        layout: { ...tableLayout, paddingTop: () => 2, paddingBottom: () => 2 } });
      else content.push({ ...paragraph('No sensor values supplied.', 'meta'), id: captureId });
      const derived = derivedVitalRows(r, patient.age);
      if (derived.length) content.push({ fontSize: 8.25, lineHeight: 1.0, margin: [0, 5, 0, 0],
        table: { headerRows: 1, keepWithHeaderRows: 1, widths: [140,70,'*'],
        body: [[...['Derived calculation','Value','Basis'].map(s => ({ text: s, style: 'th', fillColor: '#e1f5f2' }))],
          ...derived.map(row => [paragraph(row.label), paragraph(row.value + ' ' + row.unit), paragraph(row.note)])] },
        layout: { ...tableLayout, paddingTop: () => 2, paddingBottom: () => 2 } },
        paragraph('Derived values use this capture’s own height/weight and 8-second waveform samples for clinician review. Short-term HRV and the screening stress level are not clinical HRV reports or diagnoses; adult BMI categories are a WHO reference, not a diagnosis.', 'meta'));
      const plots: Content[] = [];
      for (const kind of ['ecg','pulse'] as const) {
        const wave = r.waveforms[kind];
        if (!wave) continue;
        const plot = traceGeometry(wave,kind), title = kind === 'ecg' ? 'ECG rhythm strip' : 'Optical pulse waveform';
        const strip: Content[] = [label(title)];
        if (plot) strip.push({ svg: traceSvg(plot, kind), width: 503 },
          { columns: [{ text: '−8 s' },{ text: '−4 s', alignment: 'center' },{ text: 'Capture (0 s)', alignment: 'right' }], style: 'meta' },
          meta(['Amplitude ' + plot.low + ' to ' + plot.high + ' ' + wave.unit, 'Major grid 0.2 s × ' + plot.step + ' ' + wave.unit, wave.status]));
        else strip.push(meta([wave.clear ? 'Trace cleared at capture.' : 'No waveform samples available.',wave.status]));
        plots.push(...strip);
      }
      if (plots.length) content.push({ stack: plots, unbreakable: true });
    }
    for (const im of visit.images) content.push(await reportImage(im));
  }
  const record = await dataUrl(new Blob([JSON.stringify(scoped)], { type: 'application/json' }));
  const definition: TDocumentDefinitions = { info: { title: scope === 'latest' ? 'AMAR Clinical latest visit report' : 'AMAR Clinical patient history', author: 'AMAR Connect' },
    pageSize: 'A4', pageMargins: [46,81,46,54], defaultStyle: { font: 'Record', fontSize: 9, color: '#1e2225', lineHeight: 1.16 },
    // Keep care headings, recording metadata and speaker labels with the start of their text.
    pageBreakBefore: (node, page) => {
      const target = node.id?.match(/^(.+)-(heading|speaker|caption)$/)?.[1];
      return !!target && !page.getFollowingNodesOnPage().some(next => next.id === target);
    },
    header: {
      margin: [46,25,46,0],
      stack: [
        { columns: [
          { width: 112, stack: [logo] },
          { width: '*', text: 'Connect', fontSize: 16, bold: true, color: '#113439', margin: [0,0,0,0] },
          { width: 240, alignment: 'right', stack: [
            { text: scope === 'latest' ? 'Latest visit report' : 'Clinical screening report', fontSize: 13, bold: true, color: '#006d67' },
            { text: 'Issued ' + dateLabel(generated), fontSize: 8, color: '#526468' },
          ] },
        ], margin: [0,0,0,10] },
        rule('#00857e', 1.7),
      ],
    },
    footer: (page,total) => ({ stack: [rule(), { columns: [
      { width: '*', stack: [
        { ...paragraph((preview ? 'SAMPLE   ·   ' : 'CONFIDENTIAL   ·   ') + (patient.displayId ?? patient.id)), bold: true },
        { text: 'Screening record for clinician review. This report does not prescribe treatment.', fontSize: 7 },
      ] },
      { width: 70, text: page + ' / ' + total, alignment: 'right' },
    ], margin: [0,7,0,0] }], margin: [46,10,46,0], fontSize: 8, color: '#526468' }),
    styles: { kicker: { fontSize: 8, bold: true, color: '#006d67', characterSpacing: 0.9, margin: [4,4,4,2] },
      person: { fontSize: 18, bold: true, color: '#113439', margin: [0,1,0,4] },
      visit: { fontSize: 11, bold: true, color: '#115551', margin: [6,3,0,3] },
      section: { fontSize: 13, color: '#113439', bold: true, margin: [0,13,0,3] }, subheading: { fontSize: 10, color: '#006d67', bold: true, margin: [0,9,0,3] },
      meta: { fontSize: 8, color: '#526468', margin: [0,2,0,4] }, key: { bold: true, color: '#486668', fontSize: 8 }, th: { bold: true, fontSize: 8 } },
    files: { record: { src: record, name: 'patient-history.json', description: 'Patient record including capture-time waveform samples and units' } }, content };
  await pdfMake.createPdf(definition).download('AMAR-' + patient.id.replace(/[^\w.-]/g, '_') + (scope === 'latest' ? '-latest-report.pdf' : '-full-report.pdf'));
}
