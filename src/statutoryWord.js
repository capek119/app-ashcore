import {
  AlignmentType, Bookmark, BorderStyle, Document, HeadingLevel, InternalHyperlink,
  Packer, Paragraph, Table, TableCell, TableLayoutType, TableRow, TextRun, WidthType,
} from 'docx';

const font = 'Times New Roman';
const sheetWidth = 9410;
const noBorder = { style: BorderStyle.NONE };
const rule = { style: BorderStyle.SINGLE, color: 'B7B7B7', size: 4 };
const noBorders = { top:noBorder, bottom:noBorder, left:noBorder, right:noBorder, insideHorizontal:noBorder, insideVertical:noBorder };
const numberFormat = new Intl.NumberFormat('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const amount = value => typeof value !== 'number' || !Number.isFinite(value) ? '—' :
  value < 0 ? '(' + numberFormat.format(-value) + ')' : numberFormat.format(value);
const wordText = value => String(value ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '');
const noteNum = title => Number(/^([0-9]+)\.\s/.exec(title)?.[1] || 0);
const available = row => row.kind || row.values.some(value => value != null);
const target = key => 'stmt_' + key.replace(/[^a-zA-Z0-9_]/g, '_');
const noteTarget = number => 'note_' + number;

const text = (content, options = {}) => new TextRun({ text:wordText(content), font, ...options });
const link = (label, anchor) => new InternalHyperlink({
  anchor, children:[text(label, { underline:{}, color:'2E455B' })],
});

function paragraph(content, options = {}) {
  const { bookmark, bold, size, ...p } = options;
  const runs = Array.isArray(content) ? content : wordText(content).split(/\r\n?|\n/).map((line,i) => text(line, { bold,size, break:i ? 1 : undefined }));
  return new Paragraph({
    spacing:{ after:100, line:276 }, ...p,
    children:bookmark ? [new Bookmark({ id:bookmark, children:runs })] : runs,
  });
}

function heading(content, level, options = {}) {
  return paragraph(content, { heading:level, bold:true, size:level===HeadingLevel.HEADING_1?27:22,
    spacing:{ before:180, after:130 }, keepNext:true, ...options });
}

function cell(value, width, { align = AlignmentType.LEFT, header = false, kind = '', numeric = false, ref } = {}) {
  const isSum = numeric && (kind==='subtotal' || kind==='total');
  return new TableCell({
    width:{ size:width, type:WidthType.DXA },
    margins:{ top:38, bottom:38, left:78, right:78 },
    borders:{
      top:isSum ? rule : noBorder, bottom:numeric && kind==='total' ? { style:BorderStyle.DOUBLE,size:5,color:'444444' } : numeric && header ? rule : noBorder,
      left:noBorder, right:noBorder,
    },
    children:[paragraph(ref ? [link(value, ref)] : value, {
      alignment:align, bold:header || ['heading','subtotal','total'].includes(kind),
      size:20, spacing:{ after:0, line:246 }, ...(kind==='indent' ? { indent:{ left:220 } } : {}),
    })],
  });
}

function schedule(rows, labels, noteLabel, knownNotes) {
  const display = rows.filter(available);
  if (!display.some(r => r.kind!=='heading')) return null;
  const hasRefs = noteLabel != null;
  const referenceWidth = hasRefs ? 700 : 0;
  const numericWidth = labels.length > 3 ? 1420 : labels.length===3 ? 1580 : 1800;
  const numericWidths = labels.map(()=>numericWidth);
  const labelWidth = sheetWidth - referenceWidth - numericWidths.reduce((sum,w)=>sum+w,0);
  const widths = [labelWidth, ...(hasRefs?[referenceWidth]:[]), ...numericWidths];
  return new Table({
    width:{ size:sheetWidth, type:WidthType.DXA }, layout:TableLayoutType.FIXED,
    columnWidths:widths, borders:noBorders,
    rows:[
      new TableRow({
        tableHeader:true, cantSplit:true,
        children:[
          cell(hasRefs ? '' : labels.description, labelWidth, {header:true}),
          ...(hasRefs ? [cell(noteLabel,referenceWidth,{align:AlignmentType.CENTER,header:true})] : []),
          ...labels.map((label,i)=>cell(label,numericWidths[i],{align:AlignmentType.RIGHT,numeric:true,header:true})),
        ],
      }),
      ...display.map(row=>new TableRow({
        cantSplit:true,
        children:[
          cell(row.label,labelWidth,{kind:row.kind}),
          ...(hasRefs ? [cell(knownNotes.has(row.note) ? String(row.note) : '',referenceWidth,{
            align:AlignmentType.CENTER,ref:knownNotes.has(row.note)?noteTarget(row.note):undefined,
          })] : []),
          ...labels.map((_,i)=>cell(row.kind==='heading'?'':amount(row.values[i]),numericWidths[i],{
            align:AlignmentType.RIGHT,kind:row.kind,numeric:true,
          })),
        ],
      })),
    ],
  });
}

export async function buildStatutoryWordBlob(model) {
  const bm = model.lang==='ms', tr = (en,ms) => bm ? ms : en;
  const reg = model.companyRegNo ? tr('Registration No. ','No. Pendaftaran ') + model.companyRegNo
    : tr('Registration number not supplied','Nombor pendaftaran tidak dibekalkan');
  const end = model.endDate || model.years.current;
  const period = tr('For the financial period ended ','Bagi tempoh kewangan berakhir ') + end;
  const notesTitle = tr('Notes to the financial statements','Nota kepada penyata kewangan');
  const assuranceTitle = tr('Company reporting and authorisation','Pelaporan dan kelulusan syarikat');
  const noteLabel = tr('Note','Nota');
  const nil = tr('A dash indicates information not supplied; nil amounts are shown as 0.00.','Tanda sengkang bermaksud maklumat tidak dibekalkan; jumlah sifar dipaparkan sebagai 0.00.');
  const relation = tr('The accompanying notes form part of these draft financial statements.','Nota yang disertakan merupakan sebahagian daripada penyata kewangan draf ini.');
  const knownNotes = new Set(model.notes.map(n=>noteNum(n.title)).filter(Boolean));
  const yearLabels = [model.years.current+' · RM', model.years.prior ? model.years.prior+' · RM' : tr('Prior period · RM','Tempoh terdahulu · RM')];
  const figures = values => Object.assign([...values],{description:model.labelCol || tr('Description','Keterangan')});
  const human = values => (values ?? []).filter(value=>typeof value === 'string' && value.trim()).map(value=>paragraph(value,{size:20}));
  const toc = [
    ...(model.statutoryCompany ? [['approval_status',assuranceTitle]] : []),
    ...model.sections.map(s => [target(s.key),s.title]),
    ['financial_notes',notesTitle],
  ];
  const pageHead = (title, bookmark, dateText) => [
    paragraph(model.who,{ pageBreakBefore:true, bold:true, alignment:AlignmentType.CENTER, size:24, keepNext:true }),
    paragraph(reg,{alignment:AlignmentType.CENTER,size:20,keepNext:true}),
    heading(title,HeadingLevel.HEADING_1,{alignment:AlignmentType.CENTER,bookmark}),
    ...(dateText ? [paragraph(dateText,{alignment:AlignmentType.CENTER,size:20,keepNext:true})] : []),
    paragraph(model.draft,{alignment:AlignmentType.CENTER,bold:true,size:17,keepNext:true}),
  ];
  const content = [
    paragraph(model.who,{alignment:AlignmentType.CENTER,bold:true,size:38,spacing:{before:3650,after:170}}),
    paragraph(reg,{alignment:AlignmentType.CENTER,size:20}),
    heading(model.title,HeadingLevel.TITLE,{alignment:AlignmentType.CENTER,size:33,spacing:{before:720,after:150}}),
    paragraph(period,{alignment:AlignmentType.CENTER,size:22}),
    paragraph(model.basisLabel,{alignment:AlignmentType.CENTER,size:21,spacing:{before:240,after:200}}),
    paragraph(model.draft,{alignment:AlignmentType.CENTER,bold:true,size:19,spacing:{before:250,after:170}}),
    paragraph(tr('Prepared for review from the accounting records and supporting information supplied.','Disediakan untuk semakan daripada rekod perakaunan dan maklumat sokongan yang dibekalkan.'),{alignment:AlignmentType.CENTER,size:20}),
    ...pageHead(tr('Contents','Kandungan'),'contents'),
    ...toc.map(([anchor,label], i) => paragraph([text((['I','II','III','IV','V','VI'][i] || '')+'   '),link(label,anchor)])),
    paragraph(tr('The note numbers alongside statement amounts link to the accompanying notes.','Nombor nota di sebelah amaun penyata dipautkan kepada nota yang disertakan.'),{size:20}),
  ];
  if (model.statutoryCompany) content.push(
    ...pageHead(assuranceTitle,'approval_status'),
    heading(tr('Directors’ report and statement by directors','Laporan pengarah dan penyata pengarah'),HeadingLevel.HEADING_2),
    paragraph(tr('Attach the company-specific directors’ report and the statement approved and signed as required by the Companies Act 2016. No Board resolution, signatures or approval date are represented by this draft.','Lampirkan laporan khusus syarikat dan penyata pengarah yang diluluskan dan ditandatangani seperti yang diperlukan oleh Akta Syarikat 2016. Draf ini tidak mewakili resolusi, tandatangan atau tarikh kelulusan lembaga.')),
    heading(tr('Statutory declaration and audit status','Akuan berkanun dan status audit'),HeadingLevel.HEADING_2),
    paragraph(tr('Obtain the statutory declaration and attach the auditor’s report or the applicable audit-exemption documentation after review. No declaration, auditor’s opinion or audit exemption is asserted here.','Dapatkan akuan berkanun dan lampirkan laporan juruaudit atau dokumen pengecualian audit yang terpakai selepas semakan. Tiada perakuan, pendapat juruaudit atau pengecualian audit dinyatakan di sini.')),
    ...(knownNotes.has(1) ? [paragraph([link(tr('See Note 1: Basis and approval status','Lihat Nota 1: Asas dan status kelulusan'),noteTarget(1))])] : []),
  );
  for (const s of model.sections) {
    content.push(...pageHead(s.title,target(s.key),s.key==='position'?tr('As at ','Pada ')+end:period));
    const cols=s.key==='equity'?s.columns.map(c=>c+' (RM)'):yearLabels;
    const table=schedule(s.rows,figures(cols),noteLabel,knownNotes);
    if (table) content.push(table);
    content.push(...human([relation,...(s.footnotes || []),nil]));
  }
  content.push(...pageHead(notesTitle,'financial_notes',period),...human([nil]));
  for (const note of model.notes) {
    const number=noteNum(note.title);
    content.push(heading(note.title,HeadingLevel.HEADING_2,number ? {bookmark:noteTarget(number)}:{}));
    const base = schedule(note.rows ?? [],figures(note.columns ?? yearLabels),null,knownNotes);
    if (base) content.push(base);
    for (const sub of note.schedules ?? []) {
      const table=schedule(sub.rows ?? [],figures(sub.columns ?? yearLabels),null,knownNotes);
      if (table) content.push(heading(sub.title,HeadingLevel.HEADING_3),table);
    }
    content.push(...human(note.paragraphs));
    const related = number ? model.sections.filter(s=>s.rows.some(r=>r.note===number && available(r))) : [];
    if (related.length) content.push(paragraph([
      text(tr('Related statement: ','Penyata berkaitan: ')),
      ...related.flatMap((s,i) => [...(i?[text('; ')]:[]),link(s.title,target(s.key))]),text('.'),
    ],{size:20}));
  }
  return Packer.toBlob(new Document({
    title:wordText(model.who+' · '+model.title),
    styles:{ default:{ document:{ run:{font,size:22,language:{value:bm?'ms-MY':'en-MY'}} } } },
    sections:[{
      properties:{page:{size:{width:11906,height:16838},margin:{top:965,bottom:907,left:1248,right:1248}}},
      children:content,
    }],
  }));
}
