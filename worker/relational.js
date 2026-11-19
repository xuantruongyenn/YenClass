import {emptyState,validateState} from '../public/model.js';
import {COLLECTIONS,stateRoot,stateChanges,applyChanges,entriesState,cacheLeaves,updatedCacheLeaves,groupChanges} from '../public/persistence.js';
const error=(message,status=400,code)=>Object.assign(new Error(message),{status,code});
const conflict=()=>error('Dữ liệu vừa thay đổi ở cửa sổ khác. Hãy tải lại trang trước khi lưu tiếp.',409);
const now=()=>new Date().toISOString();
const bytes=value=>new TextEncoder().encode(JSON.stringify(value)).byteLength;
const parents=[
 {table:'classes',collection:'classes'},
 {table:'students',collection:'students'},
 {table:'supplementary_plans',collection:'supplementaryPlans',base:"json_set(value,'$.participants',json('[]'))"},
 {table:'lesson_sessions',collection:'sessions',base:"CASE WHEN json_type(value,'$.extras') IS NOT 'array' THEN json_set(value,'$.attendance',json('{}'),'$.makeups',json('[]')) ELSE json_set(value,'$.attendance',json('{}'),'$.makeups',json('[]'),'$.extras',json('[]')) END"},
 {table:'invoices',collection:'invoices',base:"json_set(value,'$.lines',json('[]'),'$.payments',json('[]'))"}
];
const children=[
 {table:'attendance',collection:'sessions',path:'attendance',id:'CAST(j.key AS TEXT)',position:'row_number() OVER(PARTITION BY c.id ORDER BY j.id)-1'},
 {table:'makeups',collection:'sessions',path:'makeups',id:"json_extract(j.value,'$.studentId')"},
 {table:'session_extras',collection:'sessions',path:'extras',id:"json_extract(j.value,'$.studentId')"},
 {table:'plan_students',collection:'supplementaryPlans',path:'participants',id:"json_extract(j.value,'$.studentId')"},
 {table:'invoice_items',collection:'invoices',path:'lines',id:'CAST(j.key AS TEXT)'},
 {table:'payments',collection:'invoices',path:'payments',id:"json_extract(j.value,'$.id')"}
];
export const TABLES={parents,children};
const partsSource=collection=>`SELECT json_extract(c.value,'$.id') AS id,json_extract(c.value,'$.position') AS position,json_extract(c.value,'$.value') AS value FROM book_write_parts p,json_each(p.data,'$.changes') c WHERE p.write_id=? AND json_extract(c.value,'$.collection')='${collection}'`;
const childSource=def=>`SELECT c.id AS parent_id,${def.id} AS id,${def.position||'CAST(j.key AS INTEGER)'} AS position,j.value AS data FROM (${partsSource(def.collection)}) c,json_each(c.value,'$.${def.path}') j WHERE c.value IS NOT NULL AND json_type(c.value,'$.${def.path}') IN ('array','object')`;
function dataGroups(values,max=900000){const result=[];let group=[],n=2;for(const value of values){const length=bytes(value)+1;if(length>1800000)throw error('Một mục dữ liệu quá lớn.');if(group.length&&n+length>max){result.push(group);group=[];n=2;}group.push(value);n+=length;}if(group.length)result.push(group);return result;}
export function normalizeStatements(DB,bookId,writeId){
 const result=[],gate='EXISTS(SELECT 1 FROM classroom_books WHERE id=? AND commit_id=?)';
 const add=(sql,...values)=>result.push(DB.prepare(sql).bind(...values));
 // Remove discarded parents first; their child rows cascade inside the same transaction.
 for(const d of parents)add(`DELETE FROM ${d.table} WHERE book_id=? AND id IN(SELECT id FROM (${partsSource(d.collection)}) WHERE value IS NULL) AND ${gate}`,bookId,writeId,bookId,writeId);
 for(const d of parents)add(`INSERT INTO ${d.table}(book_id,id,position,data) SELECT ?,id,position,${d.base||'value'} FROM (${partsSource(d.collection)}) WHERE value IS NOT NULL AND ${gate} ON CONFLICT(book_id,id) DO UPDATE SET position=excluded.position,data=excluded.data WHERE ${d.table}.position<>excluded.position OR ${d.table}.data<>excluded.data`,bookId,writeId,bookId,writeId);
 for(const d of children){
  add(`DELETE FROM ${d.table} WHERE book_id=? AND parent_id IN(SELECT id FROM (${partsSource(d.collection)})) AND NOT EXISTS(SELECT 1 FROM (${childSource(d)}) src WHERE src.parent_id=${d.table}.parent_id AND src.id=${d.table}.id) AND ${gate}`,bookId,writeId,writeId,bookId,writeId);
  add(`INSERT INTO ${d.table}(book_id,parent_id,id,position,data) SELECT ?,parent_id,id,position,data FROM (${childSource(d)}) WHERE ${gate} ON CONFLICT(book_id,parent_id,id) DO UPDATE SET position=excluded.position,data=excluded.data WHERE ${d.table}.position<>excluded.position OR ${d.table}.data<>excluded.data`,bookId,writeId,bookId,writeId);
 }
 return result;
}
function cacheStatements(DB,bookId,writeId,state,previous,changes){
 const next=previous.length&&changes?updatedCacheLeaves(previous,changes):cacheLeaves(state,previous),key=x=>x.collection+'\0'+x.lowerId,old=new Map(previous.map(x=>[key(x),x])),added=[];
 for(const leaf of next){const prior=old.get(key(leaf));if(!prior||(prior!==leaf&&(prior.upperId!==leaf.upperId||JSON.stringify(prior.entries)!==JSON.stringify(leaf.entries))))added.push(leaf);old.delete(key(leaf));}
 const result=[],gate='EXISTS(SELECT 1 FROM classroom_books WHERE id=? AND commit_id=?)';
 if(old.size)result.push(DB.prepare(`DELETE FROM book_cache WHERE book_id=? AND (collection,lower_id) IN(SELECT json_extract(value,'$.collection'),json_extract(value,'$.lowerId') FROM json_each(?)) AND ${gate}`).bind(bookId,JSON.stringify([...old.values()].map(x=>({collection:x.collection,lowerId:x.lowerId}))),bookId,writeId));
 for(const group of dataGroups(added))result.push(DB.prepare(`INSERT INTO book_cache(book_id,collection,lower_id,upper_id,data) SELECT ?,json_extract(value,'$.collection'),json_extract(value,'$.lowerId'),json_extract(value,'$.upperId'),json_extract(value,'$.entries') FROM json_each(?) WHERE ${gate} ON CONFLICT(book_id,collection,lower_id) DO UPDATE SET upper_id=excluded.upper_id,data=excluded.data`).bind(bookId,JSON.stringify(group),bookId,writeId));
 return result;
}
export function newBookStatements(DB,bookId,state,revision=1,updatedAt=now(),expiresAt=null){
 validateState(state);const id=crypto.randomUUID(),patch=stateChanges(emptyState(),state),groups=groupChanges(patch.changes,700000);
 const statements=[DB.prepare('INSERT INTO classroom_books(id,revision,updated_at,root_json,commit_id,expires_at) VALUES(?,?,?,?,?,?)').bind(bookId,revision,updatedAt,JSON.stringify(patch.root),id,expiresAt),DB.prepare('INSERT INTO book_writes(id,book_id,base_revision,root_json,part_count,sealed,expires_at) VALUES(?,?,?,?,?,1,?)').bind(id,bookId,revision-1,JSON.stringify(patch.root),groups.length,Math.floor(Date.now()/1000)+900)];
 for(const [part,changes] of groups.entries())statements.push(DB.prepare('INSERT INTO book_write_parts(write_id,part,data) VALUES(?,?,?)').bind(id,part,JSON.stringify({changes})));
 statements.push(...normalizeStatements(DB,bookId,id),...cacheStatements(DB,bookId,id,state,[]),DB.prepare('DELETE FROM book_writes WHERE id=?').bind(id));
 if(statements.length>48)throw error('Bản nhập quá lớn cho một lần khởi tạo. Hãy chia nhỏ dữ liệu.');return statements;
}
export function createBookStore(DB,mode='legacy'){
 async function isRelational(id){return mode==='auto'&&Boolean((await DB.prepare('SELECT ready FROM classroom_books WHERE id=?').bind(id).first())?.ready);}
 async function read(id){
  if(!await isRelational(id)){const row=await DB.prepare('SELECT data,revision,updated_at FROM app_state WHERE id=?').bind(id).first();return{state:row?JSON.parse(row.data):null,revision:row?.revision??0,updatedAt:row?.updated_at??null,storage:'legacy'};}
  const results=await DB.batch([DB.prepare('SELECT revision,updated_at,root_json FROM classroom_books WHERE id=? AND ready=1').bind(id),DB.prepare('SELECT collection,lower_id,upper_id,data FROM book_cache WHERE book_id=? ORDER BY collection,lower_id').bind(id)]);
  const meta=results[0].results[0],leaves=results[1].results.map(x=>({collection:x.collection,lowerId:x.lower_id,upperId:x.upper_id,entries:JSON.parse(x.data)}));if(!meta)throw error('Sổ lớp không còn tồn tại.',404);
  const root=JSON.parse(meta.root_json);return{state:entriesState(root,leaves),root,leaves,revision:meta.revision,updatedAt:meta.updated_at,storage:'relational'};
 }
 async function manifest(id){
  if(!await isRelational(id))return read(id);
  const r=await DB.prepare('SELECT revision,updated_at,root_json,(SELECT count(*) FROM book_cache WHERE book_id=classroom_books.id) AS part_count FROM classroom_books WHERE id=? AND ready=1').bind(id).first();
  return{storage:'relational',root:JSON.parse(r.root_json),revision:r.revision,updatedAt:r.updated_at,partCount:r.part_count};
 }
 async function page(id,revision,offset){
  if(!Number.isSafeInteger(revision)||!Number.isSafeInteger(offset)||offset<0)throw error('Trang dữ liệu không hợp lệ.');
  const r=await DB.batch([DB.prepare('SELECT revision FROM classroom_books WHERE id=? AND ready=1').bind(id),DB.prepare('SELECT collection,lower_id,upper_id,data FROM book_cache WHERE book_id=? ORDER BY collection,lower_id LIMIT 4 OFFSET ?').bind(id,offset)]);
  if(r[0].results[0]?.revision!==revision)throw conflict();return{revision,parts:r[1].results.map(x=>({collection:x.collection,lowerId:x.lower_id,upperId:x.upper_id,entries:JSON.parse(x.data)}))};
 }
 async function createStatements(id,state,revision=1,updatedAt=now(),expiresAt=null){return mode==='auto'?newBookStatements(DB,id,state,revision,updatedAt,expiresAt):[DB.prepare('INSERT INTO app_state(id,data,revision,updated_at) VALUES(?,?,?,?)').bind(id,JSON.stringify(state),revision,updatedAt)];}
 async function erase(id){if(await isRelational(id))await DB.prepare('DELETE FROM classroom_books WHERE id=?').bind(id).run();else await DB.prepare('DELETE FROM app_state WHERE id=?').bind(id).run();}
 async function cleanExpired(time){if(mode==='auto')await DB.prepare('DELETE FROM classroom_books WHERE expires_at IS NOT NULL AND expires_at<=?').bind(time).run();}
 async function commit(id,revision,root,changes,existingUpload=null){
  const previous=await read(id);if(previous.revision!==revision)throw conflict();
  const state=applyChanges(previous.state||emptyState(),root,changes);validateState(state);
  if(previous.storage!=='relational'){
   const updatedAt=now(),next=revision+1;let result;if(!revision)result=await DB.prepare('INSERT OR IGNORE INTO app_state(id,data,revision,updated_at) VALUES(?,?,?,?)').bind(id,JSON.stringify(state),next,updatedAt).run();else result=await DB.prepare('UPDATE app_state SET data=?,revision=?,updated_at=? WHERE id=? AND revision=?').bind(JSON.stringify(state),next,updatedAt,id,revision).run();if(!result.meta?.changes)throw conflict();return{revision:next,updatedAt,state,storage:'legacy'};
  }
  const writeId=existingUpload||crypto.randomUUID(),updatedAt=now(),statements=[DB.prepare('DELETE FROM book_writes WHERE expires_at<=? AND id<>?').bind(Math.floor(Date.now()/1000),writeId)];
  if(!existingUpload){statements.push(DB.prepare('INSERT INTO book_writes(id,book_id,base_revision,root_json,part_count,sealed,expires_at) VALUES(?,?,?,?,1,1,?)').bind(writeId,id,revision,JSON.stringify(root),Math.floor(Date.now()/1000)+900),DB.prepare('INSERT INTO book_write_parts(write_id,part,data) VALUES(?,0,?)').bind(writeId,JSON.stringify({changes})));}
  statements.push(DB.prepare('UPDATE classroom_books SET revision=revision+1,updated_at=?,root_json=?,commit_id=? WHERE id=? AND revision=? AND ready=1').bind(updatedAt,JSON.stringify(root),writeId,id,revision),...normalizeStatements(DB,id,writeId),...cacheStatements(DB,id,writeId,state,previous.leaves,changes));
  statements.push(DB.prepare('UPDATE book_writes SET committed_revision=?,committed_at=? WHERE id=? AND EXISTS(SELECT 1 FROM classroom_books WHERE id=? AND commit_id=?)').bind(revision+1,updatedAt,writeId,id,writeId),DB.prepare('DELETE FROM book_write_parts WHERE write_id=?').bind(writeId),DB.prepare('SELECT revision,updated_at,commit_id FROM classroom_books WHERE id=?').bind(id));
  if(statements.length>48)throw error('Bản nhập rất lớn. Hãy nhập theo từng nhóm lớp.');
  const result=await DB.batch(statements),row=result.at(-1).results[0];if(row.commit_id!==writeId)throw conflict();
  return{revision:row.revision,updatedAt:row.updated_at,storage:'relational'};
 }
 async function replace(id,state,revision){const old=await read(id);if(revision!==old.revision)throw conflict();const patch=stateChanges(old.state||emptyState(),state);return commit(id,revision,patch.root,patch.changes);}
 async function beginUpload(id,data){
  if(!await isRelational(id))throw error('Hãy tải lại trang để mở định dạng lưu mới.',409);
  if(!Number.isSafeInteger(data.revision)||data.revision<0||!Number.isInteger(data.partCount)||data.partCount<1||data.partCount>128||!data.root||bytes(data.root)>200000)throw error('Bản nhập không hợp lệ hoặc quá lớn.');
  const time=Math.floor(Date.now()/1000);await DB.prepare('DELETE FROM book_writes WHERE expires_at<=?').bind(time).run();
  const pending=await DB.prepare('SELECT count(*) n FROM book_writes WHERE book_id=? AND committed_revision IS NULL').bind(id).first();if(pending.n>=3)throw error('Đang có nhiều lần nhập chưa hoàn tất. Vui lòng thử lại sau.',429);
  const book=await DB.prepare('SELECT revision FROM classroom_books WHERE id=?').bind(id).first();if(book.revision!==data.revision)throw conflict();
  const upload=crypto.randomUUID();await DB.prepare('INSERT INTO book_writes(id,book_id,base_revision,root_json,part_count,expires_at) VALUES(?,?,?,?,?,?)').bind(upload,id,data.revision,JSON.stringify(data.root),data.partCount,time+900).run();return{id:upload};
 }
 async function uploadPart(id,upload,part,data){
  if(!Number.isInteger(part)||part<0||!Array.isArray(data.changes))throw error('Phần dữ liệu không hợp lệ.');
  const result=await DB.prepare('INSERT INTO book_write_parts(write_id,part,data) SELECT id,?,? FROM book_writes WHERE id=? AND book_id=? AND part_count>? AND sealed=0 AND expires_at>? AND (SELECT coalesce(sum(length(CAST(p.data AS BLOB))),0) FROM book_write_parts p JOIN book_writes w ON w.id=p.write_id WHERE w.book_id=book_writes.book_id)-coalesce((SELECT length(CAST(data AS BLOB)) FROM book_write_parts WHERE write_id=book_writes.id AND part=?),0)+?<=33554432 AND (SELECT coalesce(sum(length(CAST(data AS BLOB))),0) FROM book_write_parts)+?<=67108864 ON CONFLICT(write_id,part) DO UPDATE SET data=excluded.data').bind(part,JSON.stringify(data),upload,id,part,Math.floor(Date.now()/1000),part,bytes(data),bytes(data)).run();if(!result.meta?.changes)throw error('Lần nhập đã hết hạn, đã được xác nhận hoặc vượt dung lượng tải lên tạm thời.',409);return{ok:true};
 }
 async function finishUpload(id,upload){
  const time=Math.floor(Date.now()/1000),r=await DB.batch([DB.prepare('UPDATE book_writes SET sealed=1 WHERE id=? AND book_id=? AND expires_at>? AND part_count=(SELECT count(*) FROM book_write_parts WHERE write_id=?)').bind(upload,id,time,upload),DB.prepare('SELECT * FROM book_writes WHERE id=? AND book_id=? AND expires_at>?').bind(upload,id,time),DB.prepare('SELECT part,data FROM book_write_parts WHERE write_id=? AND EXISTS(SELECT 1 FROM book_writes WHERE id=? AND book_id=?) ORDER BY part').bind(upload,upload,id)]);
  const op=r[1].results[0];if(!op)throw error('Lần nhập không tồn tại hoặc đã hết hạn.',404);if(op.committed_revision!=null)return{revision:op.committed_revision,updatedAt:op.committed_at,storage:'relational'};if(!op.sealed||r[2].results.length!==op.part_count)throw error('Chưa nhận đủ dữ liệu. Vui lòng thử tải lên lại.',409);
  const changes=r[2].results.flatMap(x=>JSON.parse(x.data).changes);return commit(id,op.base_revision,JSON.parse(op.root_json),changes,upload);
 }
 async function cancelUpload(id,upload){await DB.prepare('DELETE FROM book_writes WHERE id=? AND book_id=? AND committed_revision IS NULL').bind(upload,id).run();return{ok:true};}
 return{isRelational,read,manifest,page,createStatements,erase,cleanExpired,commit,replace,beginUpload,uploadPart,finishUpload,cancelUpload};
}
