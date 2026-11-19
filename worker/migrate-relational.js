/** Administrative migration SQL. Copies happen within D1; no student data needs to leave it. */
import {TABLES} from './relational.js';
import {COLLECTIONS} from '../public/persistence.js';
const quote=value=>"'"+String(value).replaceAll("'","''")+"'";
const collectionTable={classes:'classes',students:'students',sessions:'lesson_sessions',invoices:'invoices',supplementaryPlans:'supplementary_plans'};
function rootExpression(value){let expr=`json_set(${value},'$.classes',json('[]'),'$.students',json('[]'),'$.sessions',json('[]'),'$.invoices',json('[]'))`;return `CASE WHEN json_type(${value},'$.supplementaryPlans')='array' THEN json_set(${expr},'$.supplementaryPlans',json('[]')) ELSE ${expr} END`;}
function source(bookId,revision,collection){return `SELECT json_extract(j.value,'$.id') AS id,CAST(j.key AS INTEGER) AS position,j.value AS value FROM legacy_book_snapshots s,json_each(s.data,'$.${collection}') j WHERE s.book_id=${quote(bookId)} AND s.revision=${revision} AND json_type(s.data,'$.${collection}')='array'`;}
export function migrationStatements(bookId,revision){
 if(!Number.isSafeInteger(revision)||revision<1)throw new Error('Invalid revision');const id=quote(bookId),sql=[];
 sql.push(`INSERT OR IGNORE INTO legacy_book_snapshots(book_id,revision,data,updated_at,captured_at) SELECT id,revision,data,updated_at,strftime('%Y-%m-%dT%H:%M:%fZ','now') FROM app_state WHERE id=${id} AND revision=${revision}`);
 sql.push(`DELETE FROM classroom_books WHERE id=${id} AND ready=0`);
 sql.push(`INSERT INTO classroom_books(id,revision,updated_at,root_json,ready,commit_id,expires_at) SELECT s.book_id,s.revision,s.updated_at,${rootExpression('s.data')},0,'migration',CASE WHEN s.book_id LIKE 'demo:%' THEN (SELECT expires_at FROM auth_sessions WHERE 'demo:'||token_hash=s.book_id) ELSE NULL END FROM legacy_book_snapshots s WHERE s.book_id=${id} AND s.revision=${revision}`);
 for(const d of TABLES.parents)sql.push(`INSERT INTO ${d.table}(book_id,id,position,data) SELECT ${id},id,position,${d.base||'value'} FROM (${source(bookId,revision,d.collection)})`);
 for(const d of TABLES.children)sql.push(`INSERT INTO ${d.table}(book_id,parent_id,id,position,data) SELECT ${id},c.id,${d.id},${d.position||'CAST(j.key AS INTEGER)'},j.value FROM (${source(bookId,revision,d.collection)}) c,json_each(c.value,'$.${d.path}') j WHERE json_type(c.value,'$.${d.path}') IN ('array','object')`);
 for(const collection of COLLECTIONS){
  sql.push(`WITH ranked AS(SELECT *,CAST((row_number() OVER(ORDER BY id)-1)/8 AS INTEGER) AS bucket FROM (${source(bookId,revision,collection)})),groups AS(SELECT bucket,min(id) AS first_id,json_group_array(json_object('id',id,'position',position,'value',json(value))) AS data FROM (SELECT * FROM ranked ORDER BY bucket,id) GROUP BY bucket),ranges AS(SELECT bucket,first_id,lead(first_id) OVER(ORDER BY bucket) AS upper_id,data FROM groups) INSERT INTO book_cache(book_id,collection,lower_id,upper_id,data) SELECT ${id},${quote(collection)},CASE WHEN bucket=0 THEN '' ELSE first_id END,upper_id,data FROM ranges`);
  sql.push(`INSERT INTO book_cache(book_id,collection,lower_id,upper_id,data) SELECT ${id},${quote(collection)},'',NULL,'[]' WHERE NOT EXISTS(SELECT 1 FROM book_cache WHERE book_id=${id} AND collection=${quote(collection)})`);
 }
 return sql;
}
function childrenJSON(table,parent,object=false){return object?`coalesce((SELECT json_group_object(id,json(data)) FROM (SELECT id,data FROM ${table} WHERE book_id=b.id AND parent_id=${parent}.id ORDER BY position)),'{}')`:`coalesce((SELECT json_group_array(json(data)) FROM (SELECT data FROM ${table} WHERE book_id=b.id AND parent_id=${parent}.id ORDER BY position)),'[]')`;}
function entityExpression(collection){
 if(collection==='sessions'){
  const base=`json_set(t.data,'$.attendance',json(${childrenJSON('attendance','t',true)}),'$.makeups',json(${childrenJSON('makeups','t')}))`;
  return `CASE WHEN json_type(t.data,'$.extras')='array' THEN json_set(${base},'$.extras',json(${childrenJSON('session_extras','t')})) ELSE ${base} END`;
 }
 if(collection==='invoices')return`json_set(t.data,'$.lines',json(${childrenJSON('invoice_items','t')}),'$.payments',json(${childrenJSON('payments','t')}))`;
 if(collection==='supplementaryPlans')return`json_set(t.data,'$.participants',json(${childrenJSON('plan_students','t')}))`;
 return't.data';
}
export function reconstructedStateSQL(){
 let expr='b.root_json';for(const collection of COLLECTIONS){const array=`coalesce((SELECT json_group_array(json(value)) FROM (SELECT ${entityExpression(collection)} AS value FROM ${collectionTable[collection]} t WHERE t.book_id=b.id ORDER BY t.position)),'[]')`;if(collection==='supplementaryPlans')expr=`CASE WHEN json_type(b.root_json,'$.supplementaryPlans')='array' THEN json_set(${expr},'$.supplementaryPlans',json(${array})) ELSE ${expr} END`;else expr=`json_set(${expr},'$.${collection}',json(${array}))`;}
 return expr;
}
export function reconstructedCacheSQL(){
 let expr='b.root_json';for(const collection of COLLECTIONS){const array=`coalesce((SELECT json_group_array(json(value)) FROM (SELECT json_extract(e.value,'$.value') AS value FROM book_cache c,json_each(c.data) e WHERE c.book_id=b.id AND c.collection='${collection}' ORDER BY CAST(json_extract(e.value,'$.position') AS INTEGER))),'[]')`;if(collection==='supplementaryPlans')expr=`CASE WHEN json_type(b.root_json,'$.supplementaryPlans')='array' THEN json_set(${expr},'$.supplementaryPlans',json(${array})) ELSE ${expr} END`;else expr=`json_set(${expr},'$.${collection}',json(${array}))`;}
 return expr;
}
export function verifyMigrationSQL(bookId,revision){return`SELECT b.id,b.revision,length(s.data) AS source_bytes,json(s.data)=json(${reconstructedStateSQL()}) AS exact_match,json(s.data)=json(${reconstructedCacheSQL()}) AS cache_match,(SELECT count(*) FROM book_cache WHERE book_id=b.id AND length(CAST(data AS BLOB))>=1900000) AS oversized_cache FROM classroom_books b JOIN legacy_book_snapshots s ON s.book_id=b.id AND s.revision=b.revision WHERE b.id=${quote(bookId)} AND b.revision=${revision}`;}
export function activateMigrationSQL(bookId,revision){return`UPDATE classroom_books SET ready=1 WHERE id=${quote(bookId)} AND revision=${revision} AND ready=0 AND EXISTS(SELECT 1 FROM app_state a JOIN legacy_book_snapshots s ON s.book_id=a.id AND s.revision=a.revision WHERE a.id=classroom_books.id AND a.revision=classroom_books.revision AND a.data=s.data AND a.updated_at=s.updated_at) AND EXISTS(SELECT 1 FROM (${verifyMigrationSQL(bookId,revision)}) WHERE exact_match=1 AND cache_match=1 AND oversized_cache=0)`;}
