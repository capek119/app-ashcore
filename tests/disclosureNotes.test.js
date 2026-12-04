import {test} from 'node:test';
import assert from 'node:assert/strict';
import {disclosureScope,verifiedDisclosureEntries,normalizeDisclosureWorkspace} from '../src/disclosureNotes.js';
test('notes require a reference and reviewed wording and do not cross entity, period or framework',()=>{
 const period={start:'2025-01-01',end:'2025-12-31'};
 const scope=disclosureScope('SYN-01','Meranti',period,'MFRS');
 const data=normalizeDisclosureWorkspace({scope,entries:{
  loanSecurity:{status:'provided',text:'Unsecured loan; subject to agreement',reference:'Agreement L-01'},
  relatedParties:{status:'none',reference:'RP memo, reviewed',text:''},
  commitments:{status:'none',reference:'',text:''},
  goingConcern:{status:'none',reference:'Not an applicable status',text:''},
  revenuePolicy:{status:'provided',text:'',textBm:'',reference:'Document without wording'},
 }});
 assert.deepEqual(Object.keys(verifiedDisclosureEntries(data,scope)),['loanSecurity','relatedParties']);
 for(const foreign of [
   disclosureScope('SYN-02','Other',period,'MFRS'),
   disclosureScope('SYN-01','Meranti',period,'MPERS'),
   disclosureScope('SYN-01','Meranti',{...period,end:'2026-12-31'},'MFRS')
 ]) assert.deepEqual(verifiedDisclosureEntries(data,foreign),{});
});
test('malformed disclosure values are rejected; absent state starts empty',()=>{
 assert.deepEqual(normalizeDisclosureWorkspace(undefined),{scope:'',entries:{}});
 assert.throws(()=>normalizeDisclosureWorkspace({scope:'x',entries:{loanSecurity:{status:'provided',text:{evil:1}}}}),/Invalid session field/);
});
