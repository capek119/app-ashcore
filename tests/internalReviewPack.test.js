import test from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import { compileReviewPack } from '../src/internalReviewPack.js';
test('writes ten distinct files and rejects incomplete, unsafe or duplicate exports',async()=>{
  const files=Array.from({length:10},(_,n)=>['export-'+n+'.txt',new Blob(['sample '+n])]);
  const blob=await compileReviewPack(XLSX,files);
  const bytes=new Uint8Array(await blob.arrayBuffer());
  assert.deepEqual([...bytes.slice(0,4)],[0x50,0x4b,3,4]);
  const cf=XLSX.CFB.read(bytes,{type:'array'});
  assert.equal(files.filter(([name])=>cf.FullPaths.some(p=>p.endsWith('/'+name))).length,10);
  await assert.rejects(compileReviewPack(XLSX,files.slice(1)));
  await assert.rejects(compileReviewPack(XLSX,[...files.slice(1),files[1]]));
  await assert.rejects(compileReviewPack(XLSX,[...files.slice(1),['../unsafe',new Blob(['sample'])]]));
});
