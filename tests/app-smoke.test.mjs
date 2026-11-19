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
async function boot(initialState = null, failGet = false,metadata={}) {
  const elements = new Map();
  const listeners = new Map();
  const document = { body: node(), activeElement: node(), querySelector(selector){if(!elements.has(selector))elements.set(selector,node());return elements.get(selector)}, addEventListener(type,callback){listeners.set(type,callback)}, createElement(){return node()} };
  let stored = initialState, revision = initialState ? 1 : 0;
  const requests = [];
  const fetch = async (url, options = {}) => {
    requests.push({url,options});
    if (!options.method) return { ok: !failGet, status: failGet ? 503 : 200, json: async()=>({state:stored,revision,...metadata}) };
    const data = JSON.parse(options.body); assert.equal(data.revision,revision); model.validateState(data.state); stored = data.state; revision++;
    return {ok:true,status:200,json:async()=>({revision})};
  };
  class FixedDate extends Date { constructor(...args){super(...(args.length?args:[fixedNow]))} static now(){return fixedNow} }
  const context = vm.createContext({ ...model,createPersistenceClient, todayVN: now=>model.todayVN(now ?? new Date(fixedNow)), console, Intl, Date: FixedDate, Math, JSON, Number, String, Object, Array, Set, Map, Error, RegExp, Promise, structuredClone, document, window: {addEventListener(){},scrollTo(){}}, location:{hash:'',reload(){}}, navigator:{clipboard:{writeText:async()=>{}}}, FormData: MockFormData, fetch, setTimeout:()=>0, clearTimeout(){}, URL, Blob });
  vm.runInContext(source,context,{filename:'app.js'});
  await context.harness.init();
  return { app:context.harness, elements, listeners, requests, async change(id,value,dataset={}){await listeners.get('change')({target:{id,value,dataset}})}, async click(dataset){const target={dataset,closest(selector){return selector==='[data-action]'?this:null}};await listeners.get('click')({target})}, async submit(id,fields,dataset={}){await listeners.get('submit')({preventDefault(){},target:{id,fields,dataset}})} };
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


test('weekly plan form saves Sunday recurrence, repeats next month and never duplicates moved lessons',async()=>{
 const env=await boot(tutoringFixture());await env.click({action:'tutoring-open'});assert.match(panelHTML(env),/hàng tuần/);
 await env.click({action:'tutoring-new'});await env.change('tutoring-cadence','weekly');assert.match(panelHTML(env),/Chủ nhật/);
 await env.submit('tutoring-form',{cadence:'weekly',mode:'private',classId:'class_a',title:'Phụ đạo A Chủ nhật',days:['7'],start:'14:00',end:'15:00',startDate:'2026-11-18',endDate:'',studentIds:['pupil_a'],rate_pupil_a:'90000'});
 let state=env.app.getState();assert.equal(state.supplementaryPlans.length,1);const planId=state.supplementaryPlans[0].id;
 assert.equal(state.sessions.filter(x=>x.planId===planId).length,2);assert.equal(state.students.find(x=>x.id==='pupil_a').classId,'class_a');
 await env.click({action:'generate-month'});assert.equal(env.app.getState().sessions.filter(x=>x.planId===planId).length,2);
 env.app.setMonth('2026-12');await env.click({action:'generate-month'});state=env.app.getState();assert.equal(state.sessions.filter(x=>x.planId===planId&&x.date.startsWith('2026-12')).length,4);
 env.app.go('students');assert.match(appHTML(env),/Phụ đạo: Chủ nhật 14:00/);
 await env.click({action:'weekly-stop',id:planId});assert.match(panelHTML(env),/Ngừng từ ngày/);
 await env.submit('weekly-stop-form',{stopDate:'2026-12-01'},{id:planId});state=env.app.getState();assert.ok(state.sessions.filter(x=>x.planId===planId&&x.date.startsWith('2026-12')).every(x=>x.status==='cancelled'));
 model.validateState(state);
});


test('unified tutoring form exposes both named types and all-class pupils for one-off lessons',async()=>{
 const env=await boot(tutoringFixture());env.app.go('calendar');assert.match(appHTML(env),/data-action="tutoring-open"/);assert.doesNotMatch(appHTML(env),/data-action="weekly-plans"|data-action="supplementary-new"/);
 await env.click({action:'tutoring-new'});assert.match(panelHTML(env),/id="tutoring-form"/);assert.match(panelHTML(env),/name="cadence"/);assert.match(panelHTML(env),/Phụ đạo lẻ/);assert.match(panelHTML(env),/cố định hàng tuần/);assert.match(panelHTML(env),/name="title"/);assert.match(panelHTML(env),/name="date"/);
 for(const id of ['pupil_a','pupil_b','pupil_c'])assert.match(panelHTML(env),new RegExp('value="'+id+'"'));
 await env.change('tutoring-cadence','weekly');assert.match(panelHTML(env),/name="days"/);assert.match(panelHTML(env),/name="startDate"/);assert.doesNotMatch(panelHTML(env),/name="date"/);
 await env.change('tutoring-cadence','once');assert.match(panelHTML(env),/name="date"/);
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

test('switching unified types preserves the entered name and selected pupil rates',async()=>{
 const env=await boot(tutoringFixture());await env.click({action:'tutoring-new'});
 const form=node();env.elements.set('#tutoring-form',form);form.fields={cadence:'once',mode:'private',title:'Phụ đạo An cuối tuần',classId:'class_a',date:'2026-11-22',start:'14:00',end:'15:00',studentIds:['pupil_a'],rate_pupil_a:'85000'};
 await env.change('tutoring-cadence','weekly');assert.match(panelHTML(env),/value="Phụ đạo An cuối tuần"/);assert.match(panelHTML(env),/value="85000"/);assert.match(panelHTML(env),/value="pupil_a" checked/);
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
