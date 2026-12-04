import { depreciationAddBack, nonNegative } from './taxControls.js';
import { nonnegativeNumber } from './capitalAllowance.js';

const MITRS = year => 'https://www.hasil.gov.my/en/borang/program-memfail-dokumen-yang-ditentukan-di-bawah-seksyen-82b-acp-1967-melalui-mitrs/tahun-taksiran-' + year + '/';
const FILING = 'https://www.hasil.gov.my/en/borang/program-memfail-borang-nyata/';
const RATE = 'https://www.hasil.gov.my/media/cxzdmed2/ku-8-2025-layanan-cukai-bagi-syarikat-mikro-kecil-dan-sederhana.pdf';
const FORM = 'https://www.hasil.gov.my/wp-content/uploads/Sample-Return-Form_C2026_2.pdf';
const PR_CA = 'https://phl.hasil.gov.my/pdf/pdfam/PR_6_2015.pdf';
const tr = (isEN, pair) => pair.split('|')[isEN ? 0 : 1];
const num = v => typeof v === 'number' && Number.isFinite(v) ? v : null;
const values = {
  generalProvisionBadDebt:'General bad-debt provision|Peruntukan am hutang lapuk',
  entertainmentClients:'Client entertainment adjustment|Pelarasan keraian pelanggan',
  entertainmentPotential:'Prospective-client entertainment adjustment|Pelarasan keraian bakal pelanggan',
  privateExpenses:'Private expenses|Belanja persendirian', finesAndPenalties:'Fines and penalties|Denda dan penalti',
  donationsUnapproved:'Unapproved donations|Derma tidak diluluskan', capitalExpenditure:'Capital expenditure expensed|Perbelanjaan modal dicaj',
  leavePasages:'Leave passage adjustment|Pelarasan tambang percutian', excessiveCarLease:'Excess vehicle lease|Lebihan pajakan kenderaan',
  excessiveEpfContribution:'Excess employer EPF|Lebihan caruman KWSP majikan', withholdingTaxNotPaid:'Withholding tax adjustment|Pelarasan cukai pegangan',
  foreignExchangeLossUnrealised:'Unrealised FX adjustment|Pelarasan pertukaran asing belum direalisasi',
  provisionForExpenses:'Expense provisions|Peruntukan belanja', lossOnDisposalAssets:'Book disposal loss|Kerugian pelupusan dalam akaun',
  clubEntranceFees:'Club entrance fees|Yuran kemasukan kelab', taxPenalties:'Tax penalties|Penalti cukai',
  preCommencementExpenses:'Pre-commencement expenses|Belanja prapermulaan', otherNonDeductible:'Other non-deductible expenses|Belanja lain tidak dibenarkan',
  ownerSalary:'Owner remuneration|Saraan pemilik',
  reinvestmentAllowance:'Reinvestment allowance|Elaun pelaburan semula', pioneerStatus:'Pioneer status exemption|Pengecualian taraf perintis',
  investmentTaxAllowance:'Investment tax allowance|Elaun cukai pelaburan', exportIncentive:'Export incentive|Insentif eksport',
  rdDeduction:'R&D deduction|Potongan penyelidikan dan pembangunan', lossCarryForward:'Loss brought forward applied|Kerugian bawa hadapan digunakan',
  selfRelief:'Self relief|Pelepasan diri', spouseRelief:'Spouse relief|Pelepasan pasangan', childRelief:'Child relief|Pelepasan anak',
  parentsMedical:'Parents’ medical expenses|Perbelanjaan perubatan ibu bapa', epfContribution:'EPF|KWSP', lifeInsurance:'Life insurance or takaful|Insurans hayat atau takaful',
  educationFees:'Education / medical insurance input|Input pendidikan / insurans perubatan', medicalExpenses:'Medical expenses|Perbelanjaan perubatan',
  lifestyleRelief:'Lifestyle relief|Pelepasan gaya hidup', socsoContribution:'SOCSO|PERKESO', privateRetirement:'Private retirement scheme|Skim persaraan swasta',
  sspnDeposit:'SSPN deposits|Simpanan SSPN', domesticTravel:'Domestic travel input|Input pelancongan domestik', evCharging:'EV charging input|Input pengecasan EV',
};
export function buildTaxWorkingPaper({ lang = 'EN', companyName, companyRegNo, companyType, enterpriseTaxProfile, year, reportingPeriod,
  basis, result, ca, taxSettings, smeQualified, smeReview, paidUpCapital, grossBusinessIncome } = {}) {
  if (!result?.is || !result.taxComputation || !ca || !taxSettings) return null;
  const isEN = lang !== 'BM';
  const t = pair => tr(isEN, pair);
  const is = result.is, tx = result.taxComputation;
  const ownerTax = companyType === 'ENTERPRISE';
  const supportedYear = [2025, 2026].includes(Number(year));
  const available = tx.estimateAvailable === true;
  const status = t('DRAFT FOR TAX-AGENT REVIEW – NOT A RETURN OR MITRS SUBMISSION|DRAF UNTUK SEMAKAN EJEN CUKAI – BUKAN BORANG NYATA ATAU PENGEMUKAAN MITRS');
  const title = t('Tax Computation Working Paper|Kertas Kerja Pengiraan Cukai');
  const book = [
    [t('Revenue|Hasil'), num(is.rev)], [t('Cost of sales|Kos jualan'), num(is.cos)], [t('Gross profit|Untung kasar'), num(is.gp)],
    [t('Administrative expenses|Belanja pentadbiran'), num(is.adm)], [t('Operating profit|Untung operasi'), num(is.op)],
    [t('Other income|Pendapatan lain'), num(is.oi)], [t('Other expenses|Belanja lain'), num(is.oe)],
    [t('Finance costs|Kos kewangan'), num(is.fin)], [t('Profit before tax per generated accounts|Untung sebelum cukai mengikut akaun yang dijana'), num(is.pbt)],
    [t('Posted accounting depreciation (included in accounts)|Susut nilai perakaunan direkodkan (termasuk dalam akaun)'), num(is.dep)],
  ];
  const rowMeta = (label, value) => [t(label), value];
  const metadata = [
    rowMeta('Entity|Entiti', companyName || '—'), rowMeta('Registration no.|No. pendaftaran', companyRegNo || '—'),
    rowMeta('Entity type|Jenis entiti', companyType || '—'), rowMeta('Selected year of assessment|Tahun taksiran dipilih', year == null ? '—' : String(year)),
    rowMeta('Financial period|Tempoh kewangan', reportingPeriod ? reportingPeriod.start + ' to ' + reportingPeriod.end : '—'),
    rowMeta('CA basis period used|Tempoh asas elaun modal digunakan', basis ? basis.start + ' to ' + basis.end : '—'),
  ];
  if (ownerTax) metadata.push(rowMeta('Owner tax profile|Profil cukai pemilik', enterpriseTaxProfile || '—'));
  if (companyType === 'SDN_BHD') {
    metadata.push(rowMeta('Preferential rate condition used by engine|Syarat kadar cukai keutamaan oleh sistem', smeQualified
      ? t('Preferential-rate review passed in app|Semakan kadar keutamaan lulus dalam aplikasi')
      : t('Default non-preferential treatment; verify eligibility|Layanan lalai tanpa kadar keutamaan; sahkan kelayakan')));
    metadata.push(rowMeta('Paid-up ordinary share capital input (RM)|Input modal berbayar syer biasa (RM)', nonnegativeNumber(paidUpCapital)),
      rowMeta('Gross business income input (RM)|Input pendapatan kasar perniagaan (RM)', nonnegativeNumber(grossBusinessIncome)),
      rowMeta('Foreign ownership input (%)|Input pemilikan asing (%)', nonnegativeNumber(smeReview?.foreignOwnership)));
  }
  const manual = taxSettings.addBackExpenses || {};
  const label = key => values[key] ? t(values[key]) : key;
  const manualAddbacks = Object.entries(manual).filter(([key,value]) => key !== 'depreciation' && nonNegative(value) > 0).map(([key,value]) =>
    [label(key), nonNegative(value), t('User-entered adjustment; substantiate|Pelarasan dimasukkan pengguna; sertakan bukti')]);
  const addbacks = [[t('Accounting depreciation add-back|Tambahan semula susut nilai perakaunan'), depreciationAddBack(is.dep,manual.depreciation),
    nonnegativeNumber(manual.depreciation) === null ? t('Generated accounting depreciation|Susut nilai perakaunan yang dijana') : t('Manual replacement of posted amount|Amaun manual menggantikan amaun direkodkan')], ...manualAddbacks,
    [t('Total add-backs in tax engine|Jumlah tambahan semula dalam sistem cukai'), num(tx.totalAddBack), '']];
  const additional = ownerTax ? taxSettings.personalDeductions : taxSettings.corporateDeductions;
  const deductions = Object.entries(additional || {}).filter(([key, value]) => !['capitalAllowance','capitalAllowanceManual'].includes(key) && nonNegative(value) > 0)
    .map(([key,value]) => [label(key), nonNegative(value), available ? t('Manual amount included by engine; statutory eligibility not verified|Amaun manual dalam sistem; kelayakan berkanun belum disahkan') :
      t('Input only; no estimate computed|Input sahaja; anggaran tidak dikira')]);
  const availableCA = num(tx.availableCA), absorbedCA = num(tx.capitalAllowance);
  const bridge = [
    [t('Profit before tax per generated accounts|Untung sebelum cukai mengikut akaun yang dijana'), num(is.pbt)],
    [t('Add: non-deductible expense adjustments|Tambah: pelarasan belanja tidak dibenarkan'), num(tx.totalAddBack)],
    [t('Adjusted profit before tax deductions|Untung larasan sebelum potongan cukai'), num(tx.adjustedProfit)],
    [t('Other income excluded when setting the provisional business CA cap|Pendapatan lain dikecualikan untuk menentukan had sementara elaun modal perniagaan'), nonNegative(is.oi)],
    [t('CA available in this estimate (per schedule/override)|Elaun modal tersedia dalam anggaran ini (jadual/amaun manual)'), availableCA],
    [t('Less: CA absorbed in this estimate|Tolak: elaun modal diserap dalam anggaran ini'), absorbedCA],
    [t('Current-year CA not absorbed, before agent review|Elaun modal tahun semasa belum diserap, sebelum semakan ejen'), num(tx.unabsorbedCA)],
    [t('Less: other deductions applied in engine|Tolak: potongan lain yang digunakan dalam sistem'), available ? num(tx.otherDeductions) : null],
    [t('Estimated chargeable income|Anggaran pendapatan bercukai'), available ? num(tx.taxableIncome) : null],
    [t('Gross estimated income tax|Anggaran cukai pendapatan kasar'), available ? num(tx.grossTax) : null],
  ];
  if (ownerTax) {
    bridge.push([t('Less: individual rebate|Tolak: rebat individu'), available ? num(tx.individualRebate) : null],
      [t('Less: eligible zakat rebate used|Tolak: rebat zakat yang digunakan'), available ? num(tx.zakat) : null]);
  }
  bridge.push([t('Estimated current-year tax before payments or credits|Anggaran cukai tahun semasa sebelum bayaran atau kredit'), available ? num(tx.netTax) : null]);
  const rates = (tx.brackets || []).map(row => [row.range, num(row.amount), num(row.rate), num(row.tax)]);
  const caRows = (ca.rows || []).map(({ item, calculation: c }, idx) => [
    String(item.assetId || item.id || idx + 1), item.description || '', item.category || '',
    num(c.openingResidual), nonnegativeNumber(item.cost), num(c.rates?.ia), num(c.ia), num(c.rates?.aa), num(c.aa),
    num(c.totalCA), num(c.closingResidual), c.warning || (c.isFutureYear ? t('Outside basis period|Di luar tempoh asas') : ''),
  ]);
  const caDates = (ca.rows || []).map(({ item }, idx) => [String(item.assetId || item.id || idx + 1),
    item.acquisitionDate || '', item.firstUseDate || '', item.confirmedBasisEnd || '', item.disposalDate || '']);
  const caSummary = [
    [t('Schedule-based current CA|Elaun modal semasa mengikut jadual'), num(ca.computedCA)],
    [t('Manual override (only if active)|Amaun manual (jika aktif)'), ca.overrideActive ? num(ca.appliedCA) : null],
    [t('CA used in the estimate, before absorption cap|Elaun modal digunakan dalam anggaran, sebelum had serapan'), availableCA],
    [t('CA absorbed|Elaun modal diserap'), absorbedCA],
    [t('Current-year CA not absorbed|Elaun modal tahun semasa belum diserap'), num(tx.unabsorbedCA)],
    [t('Prior unabsorbed CA brought forward (not captured)|Elaun modal belum diserap dibawa hadapan (tidak direkodkan)'), null],
    [t('Balancing allowances or charges (not computed)|Elaun atau kenaan imbangan (tidak dikira)'), null],
  ];
  const notes = [
    t('This is a review copy of the Ashcore estimate, not e-C, an official tax return, or a complete document set for MITRS. Figures are unaudited.|Ini salinan semakan anggaran Ashcore, bukan e-C, borang nyata rasmi atau set dokumen lengkap MITRS. Angka tidak diaudit.'),
    t('A dash means not available or not captured, not nil. The engine uses an aggregate, provisional tax bridge; confirm source-by-source income, exempt income, losses, ordering, reliefs and deductions against supporting evidence.|Sengkang bermaksud tidak tersedia atau tidak direkodkan, bukan sifar. Sistem menggunakan pengiraan sementara secara agregat; sahkan pendapatan mengikut punca, pendapatan dikecualikan, kerugian, turutan, pelepasan dan potongan berdasarkan dokumen sokongan.'),
    t('Retain the detailed income statement and tax-adjustment evidence. Reconcile historical tax residuals and unabsorbed allowances with the prior filed computations. This export cannot substantiate eligibility, assess all incentive restrictions, or calculate balancing allowances and charges.|Simpan penyata pendapatan terperinci dan bukti pelarasan cukai. Padankan baki perbelanjaan dan elaun belum diserap dengan pengiraan cukai terdahulu. Eksport ini tidak mengesahkan kelayakan, menilai semua sekatan insentif, atau mengira elaun dan kenaan imbangan.'),
    t('CP204 estimates and actual instalments, tax credits, prior assessments, and balances due/refundable are not verified or netted here. Match them separately to MyTax records and receipts.|Anggaran CP204, ansuran sebenar, kredit cukai, taksiran terdahulu dan baki kena dibayar/dibayar balik tidak disahkan atau ditolak di sini. Padankan secara berasingan dengan rekod dan resit MyTax.'),
  ];
  if (ownerTax) notes.push(t('An available personal estimate belongs to a resident sole proprietor and is not a tax expense of the business. Partnership and unsupported/non-resident owner cases require separate computation.|Anggaran individu yang tersedia adalah untuk pemilik tunggal bermastautin dan bukan belanja cukai perniagaan. Perkongsian dan kes pemilik tidak disokong atau tidak bermastautin memerlukan pengiraan berasingan.'));
  if (!available) notes.push(t('No tax or chargeable-income estimate was computed for the selected profile/year. Blank totals are not zero.|Tiada anggaran cukai atau pendapatan bercukai bagi profil/tahun dipilih. Jumlah kosong bukan sifar.'));
  if (!supportedYear) notes.push(t('The filing references in this working paper are for YA2025/2026 only. Obtain the applicable regime and filing rules for the selected year.|Rujukan pemfailan kertas kerja ini adalah untuk TT2025/2026 sahaja. Sahkan rejim dan peraturan pemfailan bagi tahun dipilih.'));
  if (ca.overrideActive) notes.push(t('A manual CA amount replaced the asset schedule total in the estimate. Obtain the signed supporting reconciliation.|Amaun manual menggantikan jumlah aset dalam anggaran. Dapatkan penyelarasan sokongan yang disahkan.'));
  for (const issue of ca.issues || []) notes.push(t('CA review point (engine)|Perkara semakan elaun modal (sistem)') + ': ' + (issue.description ? issue.description + ' — ' : '') + issue.warning);
  const refs = [
    [t('HASiL: Return Form Filing Programme / e-Filing|HASiL: Program Memfail Borang Nyata / e-Filing'), FILING],
    [t('HASiL: YA2025 section 82B / MITRS|HASiL: Seksyen 82B / MITRS TT2025'), MITRS(2025)],
    [t('HASiL: YA2026 section 82B / MITRS|HASiL: Seksyen 82B / MITRS TT2026'), MITRS(2026)],
    [t('HASiL: YA2026 Form C specimen|HASiL: Contoh Borang C TT2026'), FORM],
    [t('HASiL: PR 8/2025 on MSMC treatment|HASiL: KU 8/2025 mengenai layanan SMKS'), RATE],
    [t('HASiL: PR 6/2015 on qualifying expenditure and capital allowances|HASiL: KU 6/2015 mengenai perbelanjaan layak dan elaun modal'), PR_CA],
  ];
  const labelHeaders = [t('Description|Keterangan'), 'RM'];
  const sections = [
    { key: t('Tax computation|Pengiraan cukai'), headers: labelHeaders, rows: bridge },
    { key: t('Accounting basis|Asas perakaunan'), headers: labelHeaders, rows: book },
    { key: t('Add-backs|Tambahan semula'), headers: [...labelHeaders,t('Source / review status|Sumber / status semakan')], rows: addbacks },
    { key: t('Other deductions|Potongan lain'), headers: [...labelHeaders,t('Source / review status|Sumber / status semakan')], rows: deductions },
    { key: t('Rates applied|Kadar digunakan'), headers: [t('Tier|Banjaran'),t('Chargeable RM|RM bercukai'),'%',t('Tax RM|Cukai RM')], rows: rates },
    { key: t('CA reconciliation|Penyelarasan EM'), headers: labelHeaders, rows: caSummary },
    { key: t('Capital allowance by asset|Elaun modal mengikut aset'), headers: [t('Asset ID|ID aset'),t('Description|Keterangan'),t('Category|Kategori'),t('Opening tax residual RM|Baki awal cukai RM'),t('Qualifying cost RM|Kos layak RM'),'IA %','IA RM','AA %','AA RM',t('CA RM|EM RM'),t('Closing tax residual RM|Baki akhir cukai RM'),t('Review status|Status semakan')], rows: caRows },
    { key: t('Asset evidence dates|Tarikh bukti aset'), headers: [t('Asset ID|ID aset'),t('Acquired|Diperoleh'),t('First used|Diguna pertama'),t('Basis end confirmed|Akhir tempoh asas disahkan'),t('Disposed|Dilupuskan')], rows: caDates },
  ];
  return { isEN, title, status, year, metadata, sections, notes, refs };
}

const htmlText = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
export function renderTaxWorkingPaperHtml(model) {
  const { isEN, title, status, metadata, sections, notes, refs } = model;
  const t = pair => tr(isEN, pair);
  const display = v => htmlText(typeof v === 'number' ? v.toLocaleString('en-MY',{minimumFractionDigits:2,maximumFractionDigits:2}) : v ?? '—');
  const table = (headers, rows) => '<table><thead><tr>' + headers.map(h => '<th>' + htmlText(h) + '</th>').join('') + '</tr></thead><tbody>' +
    rows.map(row => '<tr>' + row.map(value => '<td' + (typeof value === 'number' ? ' class="number"' : '') + '>' + display(value) + '</td>').join('') + '</tr>').join('') + '</tbody></table>';
  return '<!doctype html><html lang="' + (isEN ? 'en' : 'ms') + '"><head><meta charset="utf-8"><title>' + htmlText(title) + '</title>' +
    '<style>@page{size:A4 landscape;margin:13mm}body{font:14px system-ui,sans-serif;color:#182638;max-width:1050px;margin:25px auto;padding:0 16px}h1{margin:0 0 8px}h2{font-size:17px}p,li{line-height:1.35}.status{border:2px solid #a24f13;padding:8px;font-weight:bold}table{width:100%;border-collapse:collapse}th,td{padding:6px;border:1px solid #bac6d4;overflow-wrap:anywhere;text-align:left;vertical-align:top}th{background:#e8eef5}.number{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}section{margin:20px 0}.wide th,.wide td{font-size:11px;padding:4px}@media print{thead{display:table-header-group}tr{break-inside:avoid}h2{break-after:avoid}body{margin:0;padding:0}}</style></head><body>' +
    '<h1>' + htmlText(title) + '</h1><p class="status">' + htmlText(status) + '</p>' + table([t('Field|Medan'),t('Value|Nilai')],metadata) +
    sections.map(({key,headers,rows}) => '<section' + (headers.length > 6 ? ' class="wide"' : '') + '><h2>' + htmlText(key) + '</h2>' +
      (rows.length ? table(headers,rows) : '<p>—</p>') + '</section>').join('') + '<h2>' + t('Review points and limitations|Perkara semakan dan had') + '</h2><ul>' +
    notes.map(x=>'<li>'+htmlText(x)+'</li>').join('') + '</ul><h2>' + t('Official references|Rujukan rasmi') + '</h2><ul>' +
    refs.map(([name,url])=>'<li><a href="'+htmlText(url)+'">'+htmlText(name)+'</a></li>').join('') + '</ul></body></html>';
}

export function taxWorkingPaperWorkbookRows(model) {
  const { isEN, title, status, metadata, sections, notes, refs } = model;
  const t = pair => tr(isEN, pair);
  return [
    { name: t('Review and sources|Semakan dan sumber'), rows: [[title], [status], [], ...metadata, [], [t('Review points and limitations|Perkara semakan dan had')], ...notes.map(v=>[v]),
      [], [t('Official references|Rujukan rasmi')], ...refs] },
    ...sections.map(section=>({name:section.key,rows:[[title], [status], [],section.headers,...section.rows]})),
  ];
}
