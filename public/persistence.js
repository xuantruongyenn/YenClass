/** Transport and lossless entity diffs shared with the relational server. */
export const COLLECTIONS=['classes','students','sessions','invoices','supplementaryPlans'];
const fail=message=>{throw new Error(message)};
const compareId=(a,b)=>{if(/^[\x00-\x7f]*$/.test(a+b))return a<b?-1:a>b?1:0;const x=Array.from(a),y=Array.from(b);for(let i=0;i<Math.min(x.length,y.length);i++){const n=x[i].codePointAt(0)-y[i].codePointAt(0);if(n)return n;}return x.length-y.length;};
const size=value=>new TextEncoder().encode(JSON.stringify(value)).byteLength;
export function stateRoot(state){const root={...state};for(const key of COLLECTIONS)if(Array.isArray(root[key]))root[key]=[];return root;}
export function stateChanges(before,after){
 const changes=[];
 for(const collection of COLLECTIONS){
  const old=new Map((before?.[collection]||[]).map((value,position)=>[value.id,{value,position}]));
  for(const [position,value] of (after[collection]||[]).entries()){
   const previous=old.get(value.id);if(!previous||previous.position!==position||JSON.stringify(previous.value)!==JSON.stringify(value))changes.push({collection,id:value.id,position,value});old.delete(value.id);
  }
  for(const id of old.keys())changes.push({collection,id,value:null});
 }
 return {root:stateRoot(after),changes};
}
export function applyChanges(before,root,changes){
 if(!root||typeof root!=='object'||Array.isArray(root)||!Array.isArray(changes))fail('Dữ liệu thay đổi không hợp lệ.');
 const state={...root},seen=new Set(),maps=new Map(COLLECTIONS.map(key=>[key,new Map((before?.[key]||[]).map((value,position)=>[value.id,{value,position}]))]));
 for(const c of changes){
  if(!c||!COLLECTIONS.includes(c.collection)||typeof c.id!=='string'||!c.id||c.id.length>150||seen.has(c.collection+'\0'+c.id))fail('Mục thay đổi bị trùng hoặc không hợp lệ.');seen.add(c.collection+'\0'+c.id);
  if(c.value===null)maps.get(c.collection).delete(c.id);
  else{if(!c.value||typeof c.value!=='object'||Array.isArray(c.value)||c.value.id!==c.id||!Number.isSafeInteger(c.position)||c.position<0||c.position>=20000)fail('Vị trí hoặc nội dung thay đổi không hợp lệ.');maps.get(c.collection).set(c.id,{value:c.value,position:c.position});}
 }
 for(const key of COLLECTIONS){const items=[...maps.get(key).values()].sort((a,b)=>a.position-b.position||a.value.id.localeCompare(b.value.id));if(Array.isArray(root[key])||items.length)state[key]=items.map(x=>x.value);}
 return state;
}
export function entriesState(root,leaves){
 const state={...root};for(const key of COLLECTIONS){const items=leaves.filter(x=>x.collection===key).flatMap(x=>x.entries).sort((a,b)=>a.position-b.position||a.id.localeCompare(b.id));if(Array.isArray(root[key])||items.length)state[key]=items.map(x=>x.value);}
 return state;
}
export function cacheLeaves(state,previous=[]){
 const result=[];
 for(const collection of COLLECTIONS){
  const entries=(state[collection]||[]).map((value,position)=>({id:value.id,position,value})).sort((a,b)=>compareId(a.id,b.id));
  const old=previous.filter(x=>x.collection===collection).sort((a,b)=>compareId(a.lowerId,b.lowerId));
  const ranges=old.length?old:[{lowerId:'',upperId:null}];
  function split(items,lowerId,upperId){
   if(size(items)>128*1024&&items.length>1){const middle=Math.floor(items.length/2),pivot=items[middle].id;split(items.slice(0,middle),lowerId,pivot);split(items.slice(middle),pivot,upperId);}
   else{if(size(items)>900*1024)fail('Một mục riêng lẻ quá lớn. Hãy rút gọn ghi chú hoặc chia nhỏ lớp học.');result.push({collection,lowerId,upperId,entries:items});}
  }
  for(const range of ranges)split(entries.filter(x=>compareId(x.id,range.lowerId)>=0&&(range.upperId==null||compareId(x.id,range.upperId)<0)),range.lowerId,range.upperId);
 }
 return result;
}
/** Rebuild only affected cache ranges; unrelated history stays byte-for-byte untouched. */
export function updatedCacheLeaves(previous,changes){
 const result=previous.slice(),dirty=new Map();
 for(const change of changes){const leaf=previous.find(x=>x.collection===change.collection&&compareId(change.id,x.lowerId)>=0&&(x.upperId==null||compareId(change.id,x.upperId)<0));if(!leaf)fail('Thiếu phần dữ liệu cần cập nhật. Hãy tải lại trang.');if(!dirty.has(leaf))dirty.set(leaf,new Map(leaf.entries.map(x=>[x.id,x])));const entries=dirty.get(leaf);if(change.value===null)entries.delete(change.id);else entries.set(change.id,{id:change.id,position:change.position,value:change.value});}
 const split=(leaf,entries)=>{if(size(entries)>128*1024&&entries.length>1){const middle=Math.floor(entries.length/2),pivot=entries[middle].id;return[...split({...leaf,upperId:pivot},entries.slice(0,middle)),...split({...leaf,lowerId:pivot},entries.slice(middle))];}if(size(entries)>900*1024)fail('Một mục riêng lẻ quá lớn.');return[{...leaf,entries}];};
 for(const [leaf,items] of dirty){const index=result.indexOf(leaf),entries=[...items.values()].sort((a,b)=>compareId(a.id,b.id));result.splice(index,1,...split(leaf,entries));}
 return result;
}
export function groupChanges(changes,max=256*1024){
 const parts=[];let group=[],bytes=2;
 for(const change of changes){const n=size(change)+1;if(n>900*1024)fail('Một mục riêng lẻ quá lớn để lưu.');if(group.length&&bytes+n>max){parts.push(group);group=[];bytes=2;}group.push(change);bytes+=n;}
 if(group.length||!parts.length)parts.push(group);return parts;
}
export function createPersistenceClient(request){
 async function api(path,options={}){const response=await request(path,options),data=await response.json();if(!response.ok){const error=new Error(data.error||'Chưa xử lý được yêu cầu ('+response.status+').');error.status=response.status;error.code=data.code;error.writeBlockedUntil=data.writeBlockedUntil;throw error;}return data;}
 async function load(){
  for(let attempt=0;attempt<3;attempt++)try{
   const meta=await api('/api/state?paged=1');if(meta.storage!=='relational')return meta;
   const leaves=[];for(let offset=0;offset<meta.partCount;offset+=4){const part=await api('/api/state/parts?revision='+meta.revision+'&offset='+offset);leaves.push(...part.parts);}
   return {...meta,state:entriesState(meta.root,leaves)};
  }catch(error){if(error.status!==409||attempt===2)throw error;}
 }
 async function save(before,after,revision,workspaceKey,relational){
  const headers={'Content-Type':'application/json',...(workspaceKey?{'X-Workspace-Key':workspaceKey}:{})};
  if(!relational)return api('/api/state',{method:'PUT',headers,body:JSON.stringify({state:after,revision})});
  const patch={revision,...stateChanges(before,after)};
  if(size(patch)<=512*1024)return api('/api/state',{method:'PATCH',headers,body:JSON.stringify(patch)});
  const parts=groupChanges(patch.changes),upload=await api('/api/state/uploads',{method:'POST',headers,body:JSON.stringify({revision,root:patch.root,partCount:parts.length})});
  try{for(const [part,changes] of parts.entries())await api('/api/state/uploads/'+upload.id+'/parts/'+part,{method:'PUT',headers,body:JSON.stringify({changes})});return await api('/api/state/uploads/'+upload.id+'/commit',{method:'POST',headers,body:'{}'});}
  catch(error){try{await api('/api/state/uploads/'+upload.id,{method:'DELETE',headers});}catch{}throw error;}
 }
 return {load,save};
}
