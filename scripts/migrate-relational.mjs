/** Explicit, verified migration. Does not change accounts, passwords or authentication sessions. */
import {readFile} from 'node:fs/promises';
import {migrationStatements,verifyMigrationSQL,activateMigrationSQL} from '../worker/migrate-relational.js';
const config=JSON.parse(await readFile(new URL('../cloudflare/deployment.json',import.meta.url),'utf8'));
const token=process.env.CLOUDFLARE_API_TOKEN;if(!token)throw new Error('Set CLOUDFLARE_API_TOKEN with D1 read/write permission. Never commit it.');
const url='https://api.cloudflare.com/client/v4/accounts/'+config.account_id+'/d1/database/'+config.database_id+'/query';
async function query(sql){const response=await fetch(url,{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify({sql})}),body=await response.json();if(!response.ok||!body.success||body.result.some(x=>x.success===false))throw new Error('D1 migration query failed; inactive copies remain invisible and the original book stays available.');return body.result;}
const inventory=()=>query("SELECT a.id,a.revision,length(CAST(a.data AS BLOB)) AS bytes,coalesce(b.ready,0) AS ready FROM app_state a LEFT JOIN classroom_books b ON b.id=a.id WHERE a.id='classroom' OR a.id LIKE 'teacher:%'");
let rows=(await inventory())[0].results;
if(process.argv.includes('--dry-run')){console.log(JSON.stringify({books:rows}));process.exit(0);}
for(const source of rows){
 if(source.ready){console.log(JSON.stringify({book:source.id,status:'already migrated'}));continue;}
 let migrated=false;
 for(let attempt=0;attempt<3&&!migrated;attempt++){
  const book=(await inventory())[0].results.find(x=>x.id===source.id);if(book.ready){migrated=true;break;}
  await query(migrationStatements(book.id,book.revision).join(';\n')+';');
  const check=(await query(verifyMigrationSQL(book.id,book.revision)))[0].results[0];
  if(check?.exact_match!==1||check?.cache_match!==1||check?.oversized_cache!==0)throw new Error('Verification failed. Original book is still active; do not activate the incomplete copy.');
  const activation=await query(activateMigrationSQL(book.id,book.revision));migrated=activation[0].meta.changes===1;
  if(migrated)console.log(JSON.stringify({book:book.id,revision:book.revision,verified:true}));
 }
 if(!migrated)throw new Error('Book changed during migration. Retry when the current edits are saved.');
}
