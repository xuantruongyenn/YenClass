import {readFile} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const config=JSON.parse(await readFile(path.join(root,'cloudflare/deployment.json'),'utf8'));
const token=process.env.CLOUDFLARE_API_TOKEN;if(!token)throw new Error('Set CLOUDFLARE_API_TOKEN in your environment or CI secrets. Do not commit it.');
const built=spawnSync(process.execPath,['scripts/build-cloudflare.mjs'],{cwd:root,stdio:'inherit'});if(built.status)process.exit(built.status||1);
const endpoint='https://api.cloudflare.com/client/v4/accounts/'+config.account_id+'/pages/projects/'+config.project_name;
async function api(url,options={}){const response=await fetch(url,{...options,headers:{Authorization:'Bearer '+token,...options.headers}});const data=await response.json();if(!response.ok||!data.success)throw new Error(JSON.stringify({status:response.status,errors:data.errors}));return data.result;}
const project=await api(endpoint);
if(project.deployment_configs?.production?.d1_databases?.[config.database_binding]?.id!==config.database_id)throw new Error('Production D1 binding does not match the checked-in deployment configuration.');
const code=await readFile(path.join(root,'dist-cloudflare/worker.mjs'),'utf8'),form=new FormData();
form.append('branch',config.production_branch);form.append('manifest','{}');
const rev=spawnSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'});if(rev.status===0)form.append('commit_hash',rev.stdout.trim());
form.append('commit_message','Deploy Lớp cô Yến with independent password authentication');
form.append('_worker.js',new Blob([code],{type:'application/javascript+module'}),'_worker.js');
const deployment=await api(endpoint+'/deployments',{method:'POST',body:form});
console.log(JSON.stringify({id:deployment.id,url:deployment.url,status:deployment.latest_stage?.status}));
