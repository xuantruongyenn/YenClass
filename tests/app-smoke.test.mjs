/** Source-level UI smoke tests with a minimal DOM. These are not browser/layout tests. */
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import * as model from '../public/model.js';

const raw = await readFile(new URL('../public/app.js', import.meta.url), 'utf8');
const source = raw.replace(/^import[^\n]+\n/, '').replace(/\binit\(\);\s*$/, '') + `\nglobalThis.harness = {init,go,render,openSession,invoicePanel,studentForm,classForm,rescheduleForm,makeupForm,sessionNew,commit,getState:()=>state,isDemo:()=>demo,getRevision:()=>revision,setMonth:m=>{month=m},getView:()=>view};`;
const fixedNow = Date.parse('2026-11-18T04:00:00Z');
function node() {
  const classes = new Set();
  return { innerHTML: '', textContent: '', dataset: {}, value: '', focus(){}, select(){}, click(){}, setSelectionRange(){}, querySelector(){return node()}, querySelectorAll(){return []}, classList: { add(...names){names.forEach(n=>classes.add(n))}, remove(...names){names.forEach(n=>classes.delete(n))}, toggle(name){if(classes.has(name)){classes.delete(name);return false}classes.add(name);return true} } };
}
class MockFormData {
  constructor(form) { this.entries = form.fields || {}; }
  get(name) { const value = this.entries[name]; return Array.isArray(value) ? value[0] ?? null : value ?? null; }
  getAll(name) { const value = this.entries[name]; return value == null ? [] : Array.isArray(value) ? value : [value]; }
  has(name) { return name in this.entries; }
}
async function boot(initialState = null, failGet = false) {
  const elements = new Map();
  const listeners = new Map();
  const document = { body: node(), activeElement: node(), querySelector(selector){if(!elements.has(selector))elements.set(selector,node());return elements.get(selector)}, addEventListener(type,callback){listeners.set(type,callback)}, createElement(){return node()} };
  let stored = initialState, revision = initialState ? 1 : 0;
  const requests = [];
  const fetch = async (url, options = {}) => {
    requests.push({url,options});
    if (!options.method) return { ok: !failGet, status: failGet ? 503 : 200, json: async()=>({state:stored,revision}) };
    const data = JSON.parse(options.body); assert.equal(data.revision,revision); model.validateState(data.state); stored = data.state; revision++;
    return {ok:true,status:200,json:async()=>({revision})};
  };
  class FixedDate extends Date { constructor(...args){super(...(args.length?args:[fixedNow]))} static now(){return fixedNow} }
  const context = vm.createContext({ ...model, todayVN: now=>model.todayVN(now ?? new Date(fixedNow)), console, Intl, Date: FixedDate, Math, JSON, Number, String, Object, Array, Set, Map, Error, RegExp, Promise, structuredClone, document, window: {addEventListener(){},scrollTo(){}}, location:{hash:'',reload(){}}, navigator:{clipboard:{writeText:async()=>{}}}, FormData: MockFormData, fetch, setTimeout:()=>0, clearTimeout(){}, URL, Blob });
  vm.runInContext(source,context,{filename:'app.js'});
  await context.harness.init();
  return { app:context.harness, elements, listeners, requests, async click(dataset){const target={dataset,closest(selector){return selector==='[data-action]'?this:null}};await listeners.get('click')({target})}, async submit(id,fields,dataset={}){await listeners.get('submit')({preventDefault(){},target:{id,fields,dataset}})} };
}
const appHTML = env => env.elements.get('#app').innerHTML;
const panelHTML = env => env.elements.get('#overlay').innerHTML;

test('demo initialization renders all six views and source-generated drawers', async()=>{
  const env=await boot(); assert.equal(env.app.isDemo(),true); assert.match(appHTML(env),/dữ liệu minh họa/);
  for(const view of ['overview','calendar','classes','students','tuition','settings']){env.app.go(view);assert.equal(env.app.getView(),view);assert.ok(appHTML(env).length>1000,view);assert.doesNotMatch(appHTML(env),/\bundefined\b|NaN/,view)}
  const state=env.app.getState();
  env.app.openSession(state.sessions.find(s=>s.date==='2026-11-18').id); assert.match(panelHTML(env),/Điểm danh/); assert.match(panelHTML(env),/Nội dung &amp; bài tập|Nội dung & bài tập/);
  env.app.invoicePanel('linh'); assert.match(panelHTML(env),/Phiếu học phí/); assert.match(panelHTML(env),/Lịch sử đóng học phí/); assert.match(panelHTML(env),/Ghi nhận đã đóng/);
  env.app.studentForm('an'); assert.match(panelHTML(env),/Hồ sơ học sinh/); assert.match(panelHTML(env),/120000/);
  env.app.classForm('lop_a'); assert.match(panelHTML(env),/Chỉnh sửa lớp học/);
  env.app.rescheduleForm(state.sessions[0].id); assert.match(panelHTML(env),/Lưu lịch mới/);
  env.app.makeupForm('lop_a_2026-11-17','linh'); assert.match(panelHTML(env),/Đã xếp học bù/);
  assert.equal(env.requests.length,1,'demo view operations must not persist sample data');
});

test('real empty state renders each view and persists class → pupil → attendance → invoice → payment workflow', async()=>{
  const env=await boot(model.emptyState()); assert.equal(env.app.isDemo(),false);
  for(const view of ['overview','calendar','classes','students','tuition','settings']){env.app.go(view);assert.doesNotMatch(appHTML(env),/\bundefined\b|NaN/,view)}
  await env.submit('class-form',{name:'Lớp thử',subject:'Toán',days:['2','4'],start:'17:30',end:'19:30',rate:'120000',color:'#087e8b'});
  let state=env.app.getState();assert.equal(state.classes.length,1);assert.equal(state.sessions.length,8);const classId=state.classes[0].id;
  await env.submit('student-form',{name:'Cháu An',classId,parentName:'Chị Hà',phone:'0900000000',joinedAt:'2026-11-01',rate:'120000'});
  state=env.app.getState();assert.equal(state.students.length,1);const studentId=state.students[0].id;const sessionId=state.sessions[0].id;
  await env.click({action:'attendance',session:sessionId,student:studentId,value:'present'});
  assert.equal(env.app.getState().sessions[0].attendance[studentId].status,'present');
  await env.click({action:'invoice-open',id:studentId});
  state=env.app.getState();assert.equal(state.invoices.length,1);assert.equal(state.invoices[0].total,120000);const invoiceId=state.invoices[0].id;
  await env.click({action:'invoice-notify',id:invoiceId});assert.ok(env.app.getState().invoices[0].notifiedAt);
  await env.submit('payment-form',{amount:'50000',date:'2026-11-18',note:'Chuyển khoản'},{id:invoiceId});
  assert.equal(model.invoiceBalance(env.app.getState().invoices[0]),70000);
  await env.submit('adjust-form',{amount:'-20000',label:'Giảm phí'},{id:invoiceId});
  state=env.app.getState();assert.equal(model.invoiceBalance(state.invoices[0]),50000);assert.equal(state.invoices[0].notifiedAt,null);model.validateState(state);
  assert.ok(env.app.getRevision()>=7);assert.ok(env.requests.filter(r=>r.options.method==='PUT').length>=6);
});

test('connection failures render a retry/sign-in state instead of a false saved state', async()=>{
  const env=await boot(null,true);assert.match(appHTML(env),/Chưa mở được sổ lớp/);assert.match(appHTML(env),/503/);assert.match(appHTML(env),/signin-with-chatgpt/);
});
