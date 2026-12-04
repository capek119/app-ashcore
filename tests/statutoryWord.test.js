import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inflateRawSync } from 'node:zlib';
import { buildStatutoryDraft } from '../src/statutoryDraft.js';
import { buildStatutoryWordBlob } from '../src/statutoryWord.js';

// Read just the generated DOCX package entries. No screen rendering or Word
// installation is needed to verify structures that must remain editable.
function zipEntries(data) {
  const entries = new Map();
  const end = data.lastIndexOf(Buffer.from([0x50,0x4b,0x05,0x06]));
  assert.ok(end > 0, 'ZIP end-of-central-directory');
  const count = data.readUInt16LE(end + 10);
  let pos = data.readUInt32LE(end + 16);
  for (let i=0;i<count;i++) {
    assert.equal(data.readUInt32LE(pos),0x02014b50);
    const method=data.readUInt16LE(pos+10), size=data.readUInt32LE(pos+20);
    const nameLength=data.readUInt16LE(pos+28), extraLength=data.readUInt16LE(pos+30), commentLength=data.readUInt16LE(pos+32);
    const local=data.readUInt32LE(pos+42), name=data.toString('utf8',pos+46,pos+46+nameLength);
    assert.equal(data.readUInt32LE(local),0x04034b50);
    const payload=local+30+data.readUInt16LE(local+26)+data.readUInt16LE(local+28);
    const bytes=data.subarray(payload,payload+size);
    if (!name.endsWith('/')) entries.set(name, method === 8 ? inflateRawSync(bytes) : bytes);
    pos+=46+nameLength+extraLength+commentLength;
  }
  return entries;
}

const base = {
  result:{
    is:{ rev:124000,cos:69000,gp:55000,pbt:30000,tax:3900,np:26100 },
    bs:{ cash:78000, cap:60000, ret:48000, drawings:0, totE:134100, totA:150000, totL:15900 },
    cf:{ openingCash:80000, closingCash:78000, netOperating:28000, netInvesting:-20000, netFinancing:-10000, netChangeInCash:-2000 },
    tb:[],
  },
  companyName:'Meranti <Trial>',companyRegNo:'20250123456',companyType:'SDN_BHD',standard:'MFRS',
  period:{start:'2025-01-01',end:'2025-12-31'},priorYear:2024,
  disclosures:{
    goingConcern:{status:'provided',text:'Reviewed funding memo',textBm:'Memo pembiayaan disemak',reference:'WP-01'},
    contingencies:{status:'pending',text:'UNREVIEWED_SECRET',reference:'Do not disclose'},
  },
};

for(const lang of ['EN','BM']) test(`native editable statutory Word package (${lang})`,async ()=>{
  const model=buildStatutoryDraft({...base,lang});
  const blob=await buildStatutoryWordBlob(model);
  const entries=zipEntries(Buffer.from(await blob.arrayBuffer()));
  const xml=entries.get('word/document.xml')?.toString('utf8');
  assert.match(entries.get('[Content_Types].xml').toString('utf8'),/wordprocessingml\.document\.main\+xml/);
  assert.match(xml,/<w:tbl>/,'editable native Word table');
  assert.match(xml,/<w:tc>/,'editable native Word cells');
  assert.match(xml,/w:pStyle w:val="Heading1"/,'native Word headings');
  assert.match(xml,/<w:tblHeader\b/,'repeat native table headings');
  assert.match(xml,/w:bookmarkStart[^>]*w:name="stmt_position"/);
  assert.match(xml,/w:hyperlink[^>]*w:anchor="note_\d+"/,'clickable note references');
  assert.match(xml,/Meranti &lt;Trial&gt;/);
  assert.match(xml,/>124,000\.00<.*>26,100\.00</s);
  assert.match(xml,/>28,000\.00<.*>\(20,000\.00\)<.*>\(10,000\.00\)</s);
  assert.match(xml,lang==='EN'?/Reviewed funding memo.*WP-01/:/Memo pembiayaan disemak.*WP-01/);
  assert.doesNotMatch(xml,/UNREVIEWED_SECRET|Do not disclose|<w:drawing|<w:altChunk|<w:pBdr/);
  assert.ok(![...entries.keys()].some(path=>path.startsWith('word/media/')));
});
