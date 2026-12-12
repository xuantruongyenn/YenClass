/** Source-level UI smoke tests with a minimal DOM. These are not browser/layout tests. */
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import * as model from '../public/model.js';
import {createPersistenceClient} from '../public/persistence.js';

const raw = await readFile(new URL('../public/app.js', import.meta.url), 'utf8');
const source = raw.replace(/^import[^\n]+\n/gm, '').replace(/\binit\(\);\s*$/, '') + `\nglobalThis.harness = {init,go,render,openSession,invoicePanel,studentForm,classForm,rescheduleForm,makeupForm,sessionNew,commit,getState:()=>state,isDemo:()=>demo,getRevision:()=>revision,setMonth:m=>{month=m},getView:()=>view};`;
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
async function boot(initialState = null, failGet = false,metadata={},fetchHook=null,opts={}) {
  const elements = new Map();
  const listeners = new Map();
  const document = { body: node(), activeElement: node(), querySelector(selector){if(!elements.has(selector))elements.set(selector,node());return elements.get(selector)}, addEventListener(type,callback){listeners.set(type,callback)}, createElement(){return node()} };
  let stored = initialState, revision = initialState ? 1 : 0;
  const requests = [];
  const fetch = async (url, options = {}) => {
    requests.push({url,options});
    if (!options.method) return { ok: !failGet, status: failGet ? 503 : 200, json: async()=>({state:stored,revision,...metadata}) };
    if (fetchHook) { const custom = await fetchHook(url, options); if (custom) return custom; }
    const data = JSON.parse(options.body); assert.equal(data.revision,revision); model.validateState(data.state); stored = data.state; revision++;
    return {ok:true,status:200,json:async()=>({revision})};
  };
  class FixedDate extends Date { constructor(...args){super(...(args.length?args:[fixedNow]))} static now(){return fixedNow} }
  const context = vm.createContext({ ...model,createPersistenceClient, todayVN: now=>model.todayVN(now ?? new Date(fixedNow)), console, Intl, Date: FixedDate, Math, JSON, Number, String, Object, Array, Set, Map, Error, RegExp, Promise, structuredClone, document, window: {addEventListener(){},scrollTo(){},matchMedia:q=>({matches:Boolean(opts.mobileViewport&&/max-width:\s*760px/.test(q))})}, location:{hash:'',reload(){}}, navigator:{clipboard:{writeText:async()=>{}}}, FormData: MockFormData, fetch, setTimeout:()=>0, clearTimeout(){}, URL, Blob });
  vm.runInContext(source,context,{filename:'app.js'});
  await context.harness.init();
  return { app:context.harness, elements, listeners, requests, async change(id,value,dataset={},checked){await listeners.get('change')({target:{id,value,dataset,checked:checked??Boolean(value)}})}, async click(dataset){const target={dataset,closest(selector){return selector==='[data-action]'?this:null}};await listeners.get('click')({target})}, async submit(id,fields,dataset={}){await listeners.get('submit')({preventDefault(){},target:{id,fields,dataset}})} };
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
  await env.submit('class-form',{name:'Lớp thử',subject:'Toán',days:['2','4'],startDate:'2026-11-01',start:'17:30',end:'19:30',rate:'120000',color:'#087e8b'});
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

function tutoringFixture() {
  const state = model.emptyState();
  state.classes = [
    { id:'class_a', name:'Lớp A', subject:'Toán 6', color:'#087e8b', days:[2], start:'17:30', end:'19:30', rate:100000, startDate:'2026-11-01', active:true },
    { id:'class_b', name:'Lớp B', subject:'Toán 7', color:'#b68b43', days:[5], start:'18:00', end:'20:00', rate:150000, startDate:'2026-11-01', active:true },
  ];
  state.students = [
    { id:'pupil_a', name:'Cháu An', classId:'class_a', joinedAt:'2026-11-01', rate:100000, parentName:'Chị Hà', phone:'', active:true },
    { id:'pupil_b', name:'Cháu Bình', classId:'class_b', joinedAt:'2026-11-01', rate:150000, parentName:'Chị Mai', phone:'', active:true },
    { id:'pupil_c', name:'Cháu Chi', classId:'class_a', joinedAt:'2026-11-01', rate:120000, parentName:'Anh Nam', phone:'', active:true },
  ];
  model.generateSessions(state,'2026-11');
  model.validateState(state);
  return state;
}

test('private supplementary session bills selected cross-class pupils at their own rates only after attendance', async()=>{
  const env=await boot(tutoringFixture());
  await env.click({action:'tutoring-new'});
  assert.match(panelHTML(env),/Phụ đạo|phụ đạo/);
  const initialCount=env.app.getState().sessions.length;
  await env.submit('tutoring-form',{
    cadence:'once',mode:'private',classId:'class_a',title:'Ôn tập trước kiểm tra',date:'2026-11-19',start:'16:00',end:'17:00',
    studentIds:['pupil_a','pupil_b'],rate_pupil_a:'70000',rate_pupil_b:'90000',topic:'Ôn phân số',
  });
  let state=env.app.getState();
  assert.equal(state.sessions.length,initialCount+1);
  const added=state.sessions.find(s=>s.kind==='supplementary');
  assert.ok(added,'form must create a supplementary session');
  assert.deepEqual(Array.from(model.rosterForSession(state,added),s=>s.id).sort(),['pupil_a','pupil_b']);
  assert.equal(model.computeInvoice(state,'pupil_a','2026-11').total,0,'selection alone does not charge tuition');
  assert.equal(model.computeInvoice(state,'pupil_b','2026-11').total,0);
  await env.click({action:'attendance',session:added.id,student:'pupil_a',value:'present'});
  await env.click({action:'attendance',session:added.id,student:'pupil_b',value:'present'});
  state=env.app.getState();
  assert.equal(model.computeInvoice(state,'pupil_a','2026-11').total,70000);
  assert.equal(model.computeInvoice(state,'pupil_b','2026-11').total,90000);
  assert.equal(model.computeInvoice(state,'pupil_c','2026-11').total,0,'unselected classmate is never enrolled or billed');
  await env.click({action:'invoice-open',id:'pupil_a'});
  assert.match(panelHTML(env),/Ôn tập trước kiểm tra|Phụ đạo|phụ đạo/);
  assert.match(panelHTML(env),/70\.000/);
  assert.ok(env.requests.filter(r=>r.options.method==='PUT').length>=4);
  model.validateState(env.app.getState());
});

test('joining an existing class charges a supplementary rate once without inventing a missed lesson', async()=>{
  const initial=tutoringFixture();
  const target=initial.sessions.find(s=>s.classId==='class_b'&&s.date==='2026-11-20');
  const original=initial.sessions.find(s=>s.classId==='class_a'&&s.date==='2026-11-17');
  const env=await boot(initial);
  await env.click({action:'tutoring-new'});
  await env.change('tutoring-mode','join');
  await env.change('tutoring-target',target.id);
  assert.match(panelHTML(env),/Ca học ghép/);
  assert.match(panelHTML(env),/value="pupil_a"/);
  assert.doesNotMatch(panelHTML(env),/value="pupil_b"/,'pupil already in the target class is not offered twice');
  await env.submit('tutoring-form',{
    cadence:'once',mode:'join',target:target.id,classId:'class_a',title:'Phụ đạo ghép lớp',
    studentIds:['pupil_a'],rate_pupil_a:'80000',
  });
  let state=env.app.getState();
  const joined=state.sessions.find(s=>s.id===target.id);
  assert.equal(state.sessions.length,initial.sessions.length,'join reuses the chosen session');
  assert.deepEqual(Array.from(model.rosterForSession(state,joined),s=>s.id).sort(),['pupil_a','pupil_b']);
  assert.equal(state.sessions.find(s=>s.id===original.id).attendance.pupil_a.status,'pending');
  assert.equal(joined.makeups.length,0,'extra tuition does not create an absence/makeup link');
  await env.click({action:'attendance',session:target.id,student:'pupil_a',value:'present'});
  await env.click({action:'attendance',session:target.id,student:'pupil_b',value:'present'});
  state=env.app.getState();
  const extraInvoice=model.computeInvoice(state,'pupil_a','2026-11');
  assert.equal(extraInvoice.total,80000);
  assert.equal(extraInvoice.lines.filter(line=>line.sessionId===target.id).length,1);
  assert.equal(model.computeInvoice(state,'pupil_b','2026-11').total,150000,'regular pupil keeps the ordinary class rate');
  assert.equal(model.computeInvoice(state,'pupil_c','2026-11').total,0);
  model.validateState(state);
});

test('named monthly charge updates a paid invoice and creates a charge-only invoice for selected pupils', async()=>{
  const initial=tutoringFixture();
  const attended=initial.sessions.find(s=>s.classId==='class_a');
  model.setAttendance(initial,attended.id,'pupil_a','present');
  const originalInvoice=model.createInvoice(initial,'pupil_a','2026-11');
  originalInvoice.notifiedAt='2026-11-10T02:00:00.000Z';
  originalInvoice.payments=[{id:'paid_original',amount:100000,date:'2026-11-10',note:'Đã chuyển khoản'}];
  const env=await boot(initial);
  await env.click({action:'charge-new'});
  assert.match(panelHTML(env),/Khoản thu|khoản thu/);
  await env.submit('charge-form',{
    studentIds:['pupil_a','pupil_b'],label:'Tài liệu ôn tập tháng 11',amount:'50000',date:'2026-11-18',
  });
  const state=env.app.getState();
  const paid=state.invoices.find(i=>i.studentId==='pupil_a'&&i.month==='2026-11');
  const chargeOnly=state.invoices.find(i=>i.studentId==='pupil_b'&&i.month==='2026-11');
  assert.equal(paid.total,150000);
  assert.equal(paid.payments.length,1);
  assert.equal(paid.payments[0].id,'paid_original');
  assert.equal(model.invoiceBalance(paid),50000);
  assert.equal(paid.notifiedAt,null,'changed amount requires a fresh notification');
  assert.equal(chargeOnly.total,50000);
  assert.equal(chargeOnly.lines.length,1);
  assert.match(chargeOnly.lines[0].label,/Tài liệu ôn tập tháng 11/);
  assert.equal(state.invoices.some(i=>i.studentId==='pupil_c'),false,'no fee created for an unselected pupil');
  assert.equal(model.computeInvoice(state,'pupil_c','2026-11').total,0);
  env.app.invoicePanel('pupil_b');
  assert.match(panelHTML(env),/Tài liệu ôn tập tháng 11/);
  assert.match(panelHTML(env),/50\.000/);
  assert.match(panelHTML(env),/Học phí \(gồm phụ đạo\)/);
  assert.match(panelHTML(env),/Khoản thu thêm/);
  assert.match(panelHTML(env),/TỔNG CẦN ĐÓNG/);
  model.validateState(state);
});


test('weekly plan form saves Sunday recurrence, repeats next month and stops directly from Classes',async()=>{
 const env=await boot(tutoringFixture());
 env.app.go('classes');assert.match(appHTML(env),/data-action="weekly-new"/);
 await env.click({action:'weekly-new'});assert.match(panelHTML(env),/Thêm lớp phụ đạo cố định/);assert.match(panelHTML(env),/Chủ nhật/);assert.match(panelHTML(env),/name="days"/);assert.match(panelHTML(env),/name="startDate"/);
 await env.submit('tutoring-form',{cadence:'weekly',mode:'private',classId:'class_a',title:'Phụ đạo A Chủ nhật',days:['7'],start:'14:00',end:'15:00',startDate:'2026-11-18',endDate:'',studentIds:['pupil_a'],rate_pupil_a:'90000'});
 let state=env.app.getState();assert.equal(state.supplementaryPlans.length,1);const planId=state.supplementaryPlans[0].id;
 assert.equal(state.sessions.filter(x=>x.planId===planId).length,2);assert.equal(state.students.find(x=>x.id==='pupil_a').classId,'class_a');
 // Current month already complete: generate-month does not send redundant PUT
 const putsBefore=env.requests.filter(r=>r.options.method==='PUT').length;
 await env.click({action:'generate-month'});assert.equal(env.requests.filter(r=>r.options.method==='PUT').length,putsBefore);assert.equal(env.app.getState().sessions.filter(x=>x.planId===planId).length,2);
 // Next month shows contextual generate bar and creates missing recurring sessions
 env.app.setMonth('2026-12');env.app.render();
 assert.match(appHTML(env),/schedule-generate-bar/);assert.match(appHTML(env),/data-action="generate-month"/);
 await env.click({action:'generate-month'});state=env.app.getState();assert.equal(state.sessions.filter(x=>x.planId===planId&&x.date.startsWith('2026-12')).length,4);
 assert.doesNotMatch(appHTML(env),/schedule-generate-bar/);
 env.app.go('students');assert.match(appHTML(env),/Phụ đạo: Chủ nhật 14:00/);
 // Classes tab exposes Ngừng lịch directly on the supplementary plan card
 env.app.go('classes');assert.match(appHTML(env),new RegExp('data-action="weekly-stop"[^>]+data-id="'+planId+'"'));assert.doesNotMatch(appHTML(env),/data-action="tutoring-open"/);
 await env.click({action:'weekly-stop',id:planId});assert.match(panelHTML(env),/Ngừng từ ngày/);
 await env.submit('weekly-stop-form',{stopDate:'2026-12-01'},{id:planId});state=env.app.getState();assert.ok(state.sessions.filter(x=>x.planId===planId&&x.date.startsWith('2026-12')).every(x=>x.status==='cancelled'));
 assert.equal(panelHTML(env),'','stopping a weekly plan closes back to Classes view');
 model.validateState(state);
});


test('calendar header keeps a single Add Session CTA with unified class/tutoring tabs and contextual monthly generation bar',async()=>{
 const env=await boot(tutoringFixture());env.app.go('calendar');
 assert.match(appHTML(env),/data-action="session-new"/);
 assert.doesNotMatch(appHTML(env),/data-action="tutoring-open"|data-action="weekly-plans"|data-action="supplementary-new"|schedule-generate-bar|data-action="generate-month"/);
 // Switching to next month surfaces contextual generate bar without writing
 env.app.setMonth('2026-12');env.app.render();
 assert.match(appHTML(env),/schedule-generate-bar/);assert.match(appHTML(env),/data-action="generate-month"/);
 env.app.setMonth('2026-11');env.app.render();
 // Unified Add Session drawer switches between class and one-off tutoring while preserving prefilled date
 await env.click({action:'session-new',date:'2026-11-22'});
 assert.match(panelHTML(env),/id="session-new-form"/);assert.match(panelHTML(env),/name="date" value="2026-11-22"/);
 assert.match(panelHTML(env),/data-action="session-new-tab" data-value="tutoring"/);
 const classFormEl=node();classFormEl.id='session-new-form';classFormEl.fields={classId:'class_a',date:'2026-11-22',start:'15:00',end:'16:30',topic:'Ôn kiểm tra'};
 env.elements.set('#session-new-form',classFormEl);
 await env.click({action:'session-new-tab',value:'tutoring'});
 assert.match(panelHTML(env),/id="tutoring-form"/);assert.match(panelHTML(env),/name="cadence" value="once"/);assert.match(panelHTML(env),/name="date" value="2026-11-22"/);assert.match(panelHTML(env),/data-action="weekly-new"/);
 for(const id of ['pupil_a','pupil_b','pupil_c'])assert.match(panelHTML(env),new RegExp('value="'+id+'"'));
 // Calendar supplementary filter isolates supplementary sessions
 const extra=model.createSupplementarySession(env.app.getState(),{classId:'class_a',title:'Kèm riêng An',date:'2026-11-22',start:'14:00',end:'15:00',participants:[{studentId:'pupil_a',rate:80000}]});
 await env.change('class-filter','supplementary');
 assert.match(appHTML(env),new RegExp('data-id="'+extra.id+'"'));
 assert.doesNotMatch(appHTML(env),new RegExp('data-id="'+env.app.getState().sessions.find(x=>x.classId==='class_a'&&!model.sessionIsSupplementary(x)).id+'"'));
});
test('new class defaults to today and saving an 18th start never generates earlier lessons',async()=>{
 const env=await boot(model.emptyState());await env.click({action:'class-new'});assert.match(panelHTML(env),/name="startDate" value="2026-11-18"/);
 await env.submit('class-form',{name:'K1',days:['2','4'],startDate:'2026-11-18',start:'17:30',end:'19:30',rate:'100000',color:'#087e8b'});
 const state=env.app.getState();assert.equal(state.classes[0].startDate,'2026-11-18');assert.deepEqual(Array.from(state.sessions,s=>s.date),['2026-11-19','2026-11-24','2026-11-26']);
});
test('clicking pupil in students or tuition opens actual monthly sessions without creating an invoice',async()=>{
 const initial=tutoringFixture(),regular=initial.sessions.find(x=>x.classId==='class_a'&&x.date==='2026-11-17');regular.topic='Phân số đã học';model.setAttendance(initial,regular.id,'pupil_a','present');
 const extra=model.createSupplementarySession(initial,{classId:'class_a',title:'Phụ đạo cháu An',date:'2026-11-22',start:'14:00',end:'15:00',participants:[{studentId:'pupil_a',rate:80000}]});model.setAttendance(initial,extra.id,'pupil_a','present');
 const env=await boot(initial);env.app.go('students');assert.match(appHTML(env),/data-action="student-open"/);await env.click({action:'student-open',id:'pupil_a'});
 assert.match(panelHTML(env),/Phân số đã học/);assert.match(panelHTML(env),/Phụ đạo cháu An/);assert.match(panelHTML(env),/180\.000/);assert.match(panelHTML(env),/Có mặt/);assert.equal(env.app.getState().invoices.length,0);assert.equal(env.requests.length,1);
 env.app.go('tuition');assert.match(appHTML(env),/data-action="student-open"/);await env.click({action:'student-open',id:'pupil_a'});assert.match(panelHTML(env),/Phân số đã học/);
 await env.click({action:'student-month-next',id:'pupil_a'});assert.match(panelHTML(env),/Tháng 12, 2026/);assert.doesNotMatch(panelHTML(env),/Phân số đã học/);
});

test('switching tutoring modes preserves the entered name and selected pupil rates',async()=>{
 const env=await boot(tutoringFixture());await env.click({action:'weekly-new'});
 const form=node();env.elements.set('#tutoring-form',form);form.fields={cadence:'weekly',mode:'private',title:'Phụ đạo An cuối tuần',classId:'class_b',days:['5'],startDate:'2026-11-18',studentIds:['pupil_a'],rate_pupil_a:'85000'};
 await env.change('tutoring-mode','join');assert.match(panelHTML(env),/value="Phụ đạo An cuối tuần"/);assert.match(panelHTML(env),/value="85000"/);assert.match(panelHTML(env),/value="pupil_a" checked/);
});

test('class form saves distinct weekday times and weekly supplementary classes appear in class and pupil filters',async()=>{
 const env=await boot(model.emptyState());
 env.app.classForm();assert.match(panelHTML(env),/Thứ học &amp; giờ học từng buổi/);assert.match(panelHTML(env),/name="start_1"/);
 await env.submit('class-form',{name:'K1',subject:'Toán',startDate:'2026-11-18',days:['1','5'],start_1:'17:00',end_1:'19:00',start_5:'18:00',end_5:'20:00',rate:'100000',color:'#087e8b'});
 let s=env.app.getState(),c=s.classes[0];assert.equal(s.sessions.find(x=>x.date==='2026-11-20').start,'18:00');assert.equal(s.sessions.find(x=>x.date==='2026-11-23').start,'17:00');
 await env.submit('student-form',{name:'An',classId:c.id,joinedAt:'2026-11-18',rate:'100000'});const pupil=env.app.getState().students[0];
 await env.submit('tutoring-form',{cadence:'weekly',mode:'private',classId:c.id,title:'Chủ nhật của An',days:['6','7'],start_6:'14:00',end_6:'15:00',start_7:'15:00',end_7:'16:00',startDate:'2026-11-18',studentIds:[pupil.id],['rate_'+pupil.id]:'180000'});
 s=env.app.getState();assert.equal(s.supplementaryPlans.length,1);const plan=s.supplementaryPlans[0];assert.equal(plan.slots[1].start,'15:00');
 env.app.go('classes');assert.match(appHTML(env),/Lớp chính/);assert.match(appHTML(env),/Lớp phụ đạo/);assert.match(appHTML(env),/Chủ nhật của An/);assert.match(appHTML(env),/Thứ 2<\/span><strong>17:00–19:00/);assert.match(appHTML(env),/Thứ 6<\/span><strong>18:00–20:00/);
 await env.click({action:'class-students',id:'plan:'+plan.id});assert.match(appHTML(env).split('<tbody>')[1].split('</tbody>')[0],/>An</);assert.match(appHTML(env),/value="plan:/);
 env.app.go('calendar');await env.change('class-filter','plan:'+plan.id);
 for(const x of s.sessions){const has=appHTML(env).includes('data-id="'+x.id+'"');assert.equal(has,x.planId===plan.id,'only the selected supplementary class appears in calendar');}
});
test('weekday checkboxes enable and require exactly their paired time fields',async()=>{
 const env=await boot();const inputs=[{disabled:true,required:false},{disabled:true,required:false}];const target={dataset:{scheduleDay:'1'},checked:true,closest:()=>({querySelectorAll:()=>inputs})};
 await env.listeners.get('change')({target});assert.ok(inputs.every(x=>!x.disabled&&x.required));target.checked=false;await env.listeners.get('change')({target});assert.ok(inputs.every(x=>x.disabled&&!x.required));
});
test('delete confirmations archive referenced classes and pupils, expose restore, and preserve unpaid invoices',async()=>{
 const state=tutoringFixture();const lesson=state.sessions.find(x=>x.classId==='class_a'&&x.date==='2026-11-03');model.setAttendance(state,lesson.id,'pupil_a','present');const invoice=model.createInvoice(state,'pupil_a','2026-11');invoice.notifiedAt='2026-11-18T01:00:00Z';model.recordPayment(invoice,20000,'2026-11-18');
 const env=await boot(state),before=JSON.stringify(invoice);
 await env.click({action:'entity-delete',kind:'student',id:'pupil_a'});assert.match(panelHTML(env),/Lưu trữ để giữ lịch sử/);assert.match(panelHTML(env),/công nợ/);assert.equal(env.app.getState().students[0].archivedAt,undefined);
 await env.click({action:'confirm-custom'});let s=env.app.getState();assert.ok(s.students[0].archivedAt);assert.equal(JSON.stringify(s.invoices[0]),before);
 env.app.go('students');let body=appHTML(env).split('<tbody>')[1].split('</tbody>')[0];assert.doesNotMatch(body,/Cháu An/);
 await env.click({action:'archive-tab',kind:'students',value:'archived'});assert.match(appHTML(env),/Cháu An/);
 env.app.studentForm('pupil_a');assert.match(panelHTML(env),/Khôi phục học sinh/);await env.click({action:'entity-restore',kind:'student',id:'pupil_a'});assert.equal(env.app.getState().students[0].archivedAt,undefined);
 await env.click({action:'entity-delete',kind:'class',id:'class_a'});await env.click({action:'confirm-custom'});
 env.app.go('classes');assert.doesNotMatch(appHTML(env),/<h2>Lớp A<\/h2>/);await env.click({action:'archive-tab',kind:'classes',value:'archived'});assert.match(appHTML(env),/<h2>Lớp A<\/h2>/);assert.match(appHTML(env),/Khôi phục/);
 env.app.go('tuition');assert.match(appHTML(env),/Cháu An/);assert.match(appHTML(env),/Đã thông báo/);assert.equal(model.invoiceBalance(env.app.getState().invoices[0]),80000);assert.equal(JSON.stringify(env.app.getState().invoices[0]),before);
});

test('compact calendar selects a day, follows class filters and remains read-only across months and list view',async()=>{
 const state=tutoringFixture(),env=await boot(state),before=JSON.stringify(env.app.getState());env.app.go('calendar');
 const agenda=()=>appHTML(env).split('<div class="mobile-day-agenda">')[1]||'';
 assert.equal((appHTML(env).match(/class="mobile-day"/g)||[]).length,42);
 await env.click({action:'calendar-day',value:'2026-11-20'});
 assert.match(agenda(),/Thứ Sáu, 20\/11|Thứ sáu, 20\/11|thứ sáu, 20\/11/);assert.match(agenda(),/Lớp B/);assert.doesNotMatch(agenda(),/Lớp A/);
 assert.match(appHTML(env),/data-value="2026-11-20"[^>]+aria-pressed="true"/);
 await env.change('class-filter','class_a');assert.match(agenda(),/Ngày này chưa có buổi học/);
 await env.click({action:'calendar-day',value:'2026-11-24'});assert.match(agenda(),/Lớp A/);assert.doesNotMatch(agenda(),/Lớp B/);
 const lesson=state.sessions.find(s=>s.classId==='class_a'&&s.date==='2026-11-24');await env.click({action:'session-open',id:lesson.id});assert.match(panelHTML(env),/Điểm danh/);
 env.app.setMonth('2026-12');env.app.render();assert.match(agenda(),/01\/12/);assert.match(agenda(),/Ngày này chưa có buổi học/);
 await env.click({action:'calendar-list'});assert.match(appHTML(env),/Chưa có buổi học trong tháng/);
 assert.equal(JSON.stringify(env.app.getState()),before);assert.equal(env.requests.filter(r=>r.options.method==='PUT').length,0);
});

test('quota notice keeps the book readable and blocks changes before sending a save request',async()=>{
 const env=await boot(model.emptyState(),false,{writeBlockedUntil:fixedNow/1000+3600,error:'Lưu thay đổi mở lại lúc 07:00 ngày 20/11.'});assert.match(appHTML(env),/Tạm thời chỉ xem và sao lưu/);assert.match(appHTML(env),/Tải bản sao lưu/);const result=await env.app.commit(s=>s.classes.push({id:'blocked',name:'Must not save',days:[2],start:'17:00',end:'18:00',rate:100000}));assert.equal(result,false);assert.equal(env.app.getState().classes.length,0);assert.equal(env.requests.length,1);assert.match(env.elements.get('#toast').textContent,/07:00/);
});

test('sidebar removes redundant copy and tuition count badge, and renames settings label',async()=>{
 const env=await boot(model.demoState());
 const html=appHTML(env);
 assert.doesNotMatch(html,/HỌC PHỤ ĐẠO|QUẢN LÝ LỚP HỌC|Một nơi nhỏ|Chăm chút từng buổi học|nav-count|bottom-badge|Dữ liệu &amp; hướng dẫn|Dữ liệu & hướng dẫn/);
 assert.match(html,/Cài đặt &amp; hướng dẫn|Cài đặt & hướng dẫn/);
 env.app.go('settings');
 assert.match(appHTML(env),/<h1 class="page-title">Cài đặt &amp; hướng dẫn|<h1 class="page-title">Cài đặt & hướng dẫn/);
});

test('per-student homework tracking is hidden by default across overview, session and student panels and toggles from settings',async()=>{
 const initial=tutoringFixture();
 const lesson=initial.sessions.find(s=>s.classId==='class_a'&&s.date==='2026-11-17');
 lesson.homeworkAssigned=true;lesson.homework='Làm bài 1–5';
 model.setAttendance(initial,lesson.id,'pupil_a','present');
 const env=await boot(initial);
 assert.doesNotMatch(appHTML(env),/data-action="homework-pending"|cần theo dõi bài tập/);
 assert.match(appHTML(env),/data-action="session-pending"|chưa hoàn tất điểm danh/);
 env.app.openSession(lesson.id);
 assert.doesNotMatch(panelHTML(env),/Theo dõi bài tập từng học sinh|name="homeworkAssigned"/);
 await env.click({action:'student-open',id:'pupil_a'});
 assert.match(panelHTML(env),/Làm bài 1–5/);
 assert.doesNotMatch(panelHTML(env),/Chưa nộp|Đã nộp/);
 env.app.go('settings');
 assert.match(appHTML(env),/id="toggle-track-homework"/);
 await env.change('toggle-track-homework',true,{},true);
 assert.equal(env.app.getState().settings.trackStudentHomework,true);
 env.app.go('overview');
 assert.match(appHTML(env),/data-action="homework-pending"/);
 env.app.openSession(lesson.id);
 assert.match(panelHTML(env),/Theo dõi bài tập từng học sinh/);
 assert.match(panelHTML(env),/name="homeworkAssigned"/);
 await env.click({action:'student-open',id:'pupil_a'});
 assert.match(panelHTML(env),/Chưa nộp/);
});

test('rapid attendance clicks and completed toggle apply optimistically without dropping clicks, coalesce saves, and rollback on failure',async()=>{
 const initial=tutoringFixture();
 const lesson=initial.sessions.find(s=>s.classId==='class_a'&&s.date==='2026-11-17');
 let releaseFirst, firstStarted, failNext=false, putCalls=0;
 const firstGate=new Promise(r=>{releaseFirst=r;});
 const firstReady=new Promise(r=>{firstStarted=r;});
 const env=await boot(initial,false,{},async()=>{
  putCalls++;
  if(failNext)return {ok:false,status:503,json:async()=>({error:'Lỗi mạng tạm thời.'})};
  if(putCalls===1){firstStarted();await firstGate;}
  return null;
 });
 env.app.openSession(lesson.id);
 const p1=env.click({action:'attendance',session:lesson.id,student:'pupil_a',value:'present'});
 await firstReady;
 // State updated immediately before the first network request resolved:
 assert.equal(env.app.getState().sessions.find(s=>s.id===lesson.id).attendance.pupil_a.status,'present');
 // Rapidly click second student and toggle completed while first PUT is still in flight:
 const p2=env.click({action:'attendance',session:lesson.id,student:'pupil_c',value:'absent'});
 const p3=env.change('',true,{sessionComplete:lesson.id},true);
 assert.equal(env.app.getState().sessions.find(s=>s.id===lesson.id).attendance.pupil_c.status,'absent');
 assert.equal(env.app.getState().sessions.find(s=>s.id===lesson.id).status,'completed');
 assert.match(panelHTML(env),/Đã dạy/);
 releaseFirst();
 await Promise.all([p1,p2,p3]);
 assert.equal(putCalls,2,'rapid queued updates coalesce into 2 sequential saves without conflicts');
 assert.equal(env.app.getRevision(),3);
 // Verify rollback if a subsequent save fails:
 failNext=true;
 await env.click({action:'attendance',session:lesson.id,student:'pupil_a',value:'absent'});
 assert.equal(env.app.getState().sessions.find(s=>s.id===lesson.id).attendance.pupil_a.status,'present','failed save reverts optimistic state');
});

test('mobile calendar day tap opens bottom sheet with prev/next navigation and prefilled add-session date, while desktop/tablet stays inline', async()=>{
 const desktop=await boot(tutoringFixture());
 desktop.app.go('calendar');
 await desktop.click({action:'calendar-day',value:'2026-11-17'});
 assert.equal(panelHTML(desktop),'','tablet/desktop should keep inline day agenda without opening bottom sheet');

 const mobile=await boot(tutoringFixture(),false,{},null,{mobileViewport:true});
 mobile.app.go('calendar');
 await mobile.click({action:'calendar-day',value:'2026-11-17'});
 assert.match(panelHTML(mobile),/class="day-sheet"/);
 assert.match(panelHTML(mobile),/Lớp A/);
 assert.match(panelHTML(mobile),/data-date="2026-11-17"/);

 await mobile.click({action:'day-sheet-shift',value:'1'});
 assert.match(panelHTML(mobile),/data-date="2026-11-18"/);
 assert.match(panelHTML(mobile),/Ngày này chưa có buổi học/);

 await mobile.click({action:'session-new',date:'2026-11-18'});
 assert.match(panelHTML(mobile),/id="session-new-form"/);
 assert.match(panelHTML(mobile),/name="date" value="2026-11-18"/);

 await mobile.click({action:'close'});
 assert.equal(panelHTML(mobile),'');
});

test('single-student session marked absent blocks saving completed and offers reschedule or cancel popup', async()=>{
 const initial=tutoringFixture();
 // class_b has only 1 student (pupil_b); class_a has 2 students (pupil_a, pupil_c)
 const solo=initial.sessions.find(s=>s.classId==='class_b'&&s.date==='2026-11-20');
 const multi=initial.sessions.find(s=>s.classId==='class_a'&&s.date==='2026-11-17');
 model.setAttendance(initial,solo.id,'pupil_b','present');
 solo.status='completed';
 const env=await boot(initial);

 // Marking the sole student absent reverts completed -> scheduled and shows modal popup
 env.app.openSession(solo.id);
 await env.click({action:'attendance',session:solo.id,student:'pupil_b',value:'absent'});
 assert.equal(env.app.getState().sessions.find(s=>s.id===solo.id).status,'scheduled');
 assert.match(panelHTML(env),/class="modal"/);
 assert.match(panelHTML(env),/data-action="session-absent-reschedule"/);
 assert.match(panelHTML(env),/data-action="session-absent-cancel"/);

 // Dismissing keeps the drawer open without modal
 await env.click({action:'session-absent-dismiss',id:solo.id});
 assert.doesNotMatch(panelHTML(env),/class="modal"/);
 assert.match(panelHTML(env),/single-absent-hint/);

 // Attempting to tick completed checkbox blocks save and re-opens popup without PUT
 const putsBefore=env.requests.filter(r=>r.options.method==='PUT').length;
 await env.change('',true,{sessionComplete:solo.id},true);
 assert.equal(env.app.getState().sessions.find(s=>s.id===solo.id).status,'scheduled');
 assert.equal(env.requests.filter(r=>r.options.method==='PUT').length,putsBefore);
 assert.match(panelHTML(env),/class="modal"/);

 // Submitting notes form with completed checked is also blocked and shows popup
 await env.click({action:'session-absent-dismiss',id:solo.id});
 await env.submit('session-notes-form',{topic:'Nghỉ ốm',homework:'',completed:'on'},{id:solo.id});
 assert.equal(env.app.getState().sessions.find(s=>s.id===solo.id).status,'scheduled');
 assert.equal(env.requests.filter(r=>r.options.method==='PUT').length,putsBefore);
 assert.match(panelHTML(env),/class="modal"/);

 // Submitting notes form WITHOUT completed still saves the note
 await env.click({action:'session-absent-dismiss',id:solo.id});
 await env.submit('session-notes-form',{topic:'Nghỉ ốm',homework:''},{id:solo.id});
 assert.equal(env.app.getState().sessions.find(s=>s.id===solo.id).topic,'Nghỉ ốm');
 assert.equal(env.app.getState().sessions.find(s=>s.id===solo.id).status,'scheduled');

 // Rescheduling from the popup moves date and resets absence to pending
 await env.change('',true,{sessionComplete:solo.id},true);
 await env.click({action:'session-absent-reschedule',id:solo.id});
 assert.match(panelHTML(env),/id="reschedule-form"/);
 assert.match(panelHTML(env),/data-reset-absent="1"/);
 await env.submit('reschedule-form',{date:'2026-11-21',start:'18:00',end:'20:00'},{id:solo.id,resetAbsent:'1'});
 const moved=env.app.getState().sessions.find(s=>s.id===solo.id);
 assert.equal(moved.date,'2026-11-21');
 assert.equal(moved.attendance.pupil_b.status,'pending');

 // Marking absent again and choosing cancel immediately cancels the session
 await env.click({action:'attendance',session:solo.id,student:'pupil_b',value:'absent'});
 assert.match(panelHTML(env),/class="modal"/);
 await env.click({action:'session-absent-cancel',id:solo.id});
 assert.equal(env.app.getState().sessions.find(s=>s.id===solo.id).status,'cancelled');
 assert.doesNotMatch(panelHTML(env),/class="modal"/);

 // Multi-student session with one absent does not trigger the popup and allows completed
 env.app.openSession(multi.id);
 await env.click({action:'attendance',session:multi.id,student:'pupil_a',value:'absent'});
 assert.doesNotMatch(panelHTML(env),/class="modal"/);
 await env.click({action:'attendance',session:multi.id,student:'pupil_c',value:'present'});
 await env.change('',true,{sessionComplete:multi.id},true);
 assert.equal(env.app.getState().sessions.find(s=>s.id===multi.id).status,'completed');
});

test('student picker exposes accent-insensitive live search across tutoring, weekly plan, supplementary add and charges', async()=>{
 const initial=tutoringFixture();
 const extraSession=model.createSupplementarySession(initial,{classId:'class_a',title:'Ôn tập',date:'2026-11-22',start:'14:00',end:'15:00',participants:[{studentId:'pupil_a',rate:80000}]});
 const env=await boot(initial);
 // 1. One-off tutoring tab
 await env.click({action:'tutoring-new'});
 assert.match(panelHTML(env),/data-picker-search/);
 assert.match(panelHTML(env),/data-search-text="chau binh lop b"/);
 // 2. Weekly plan form
 await env.click({action:'weekly-new'});
 assert.match(panelHTML(env),/data-picker-search/);
 // 3. Add student to existing supplementary session
 await env.click({action:'supplementary-add',id:extraSession.id});
 assert.match(panelHTML(env),/data-picker-search/);
 // 4. Monthly charge form
 await env.click({action:'charge-new'});
 assert.match(panelHTML(env),/data-picker-search/);

 // Live DOM filtering handles unaccented Vietnamese and toggles empty state
 const rows=[
  {dataset:{searchText:'chau an lop a'},hidden:false},
  {dataset:{searchText:'chau binh lop b'},hidden:false},
  {dataset:{searchText:'chau chi lop a'},hidden:false},
 ];
 const emptyEl={hidden:true};
 const wrap={querySelectorAll:sel=>sel==='.student-option'?rows:[],querySelector:sel=>sel==='.student-picker-empty'?emptyEl:null};
 const searchTarget={dataset:{pickerSearch:''},value:'binh',closest:()=>wrap};
 env.listeners.get('input')({target:searchTarget});
 assert.deepEqual(rows.map(r=>r.hidden),[true,false,true]);
 assert.equal(emptyEl.hidden,true);

 searchTarget.value='khong ton tai';
 env.listeners.get('input')({target:searchTarget});
 assert.deepEqual(rows.map(r=>r.hidden),[true,true,true]);
 assert.equal(emptyEl.hidden,false);

 searchTarget.value='';
 env.listeners.get('input')({target:searchTarget});
 assert.deepEqual(rows.map(r=>r.hidden),[false,false,false]);
 assert.equal(emptyEl.hidden,true);
});
