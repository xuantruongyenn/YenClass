import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyState, demoState, todayVN, generateSessions, pendingMonthlySchedule, rosterForSession, setAttendance, isSingleStudentAbsent, setSessionCompleted, addMakeup, removeMakeup, computeInvoice, createInvoice, invoiceBalance, recordPayment, invoiceChanged, reviseInvoice, updateStudentEnrollment, createSupplementarySession, addSupplementaryStudent, removeSupplementaryStudent, sessionIsSupplementary, sessionLabel, addInvoiceCharge, removeInvoiceCharge, invoiceTotals, validateState, createSupplementaryPlan, stopSupplementaryPlan, saveClass, studentMonthSessions, deletionInfo, deleteEntity, restoreEntity } from '../public/model.js';

function fixture() {
  const state = emptyState();
  state.classes.push({ id: 'a', name: 'Lớp A', days: [2, 4], start: '17:30', end: '19:30', rate: 120000 });
  state.classes.push({ id: 'b', name: 'Lớp B', days: [1, 5], start: '18:00', end: '20:00', rate: 150000 });
  state.students.push({ id: 'an', name: 'An', classId: 'a', joinedAt: '2026-11-01', rate: null, active: true });
  state.students.push({ id: 'binh', name: 'Bình', classId: 'b', joinedAt: '2026-11-01', rate: 130000, active: true });
  generateSessions(state, '2026-11');
  return state;
}
const find = (state, cls, date) => state.sessions.find(s => s.classId === cls && s.originalDate === date);

test('Vietnam calendar crosses UTC day/month at local midnight', () => {
  assert.equal(todayVN(new Date('2026-11-30T18:00:00Z')), '2026-12-01');
});
test('recurrence uses Monday=1 and produces correct November count', () => {
  const state = fixture();
  assert.equal(state.sessions.filter(s => s.classId === 'a').length, 8);
  assert.equal(state.sessions.filter(s => s.classId === 'b').length, 9);
  assert.equal(find(state, 'a', '2026-11-03').start, '17:30');
  assert.equal(find(state, 'b', '2026-11-02').start, '18:00');
});
test('generation is idempotent after session reschedule or cancellation', () => {
  const state = fixture();
  find(state, 'a', '2026-11-03').date = '2026-12-01';
  find(state, 'a', '2026-11-05').status = 'cancelled';
  assert.equal(generateSessions(state, '2026-11').length, 0);
  assert.equal(state.sessions.length, 17);
});
test('enrollment start excludes earlier sessions', () => {
  const state = fixture();
  state.students.push({ id: 'late', name: 'Mới', classId: 'a', joinedAt: '2026-11-11', active: true });
  assert.equal(rosterForSession(state, find(state, 'a', '2026-11-10')).some(s => s.id === 'late'), false);
  assert.equal(rosterForSession(state, find(state, 'a', '2026-11-12')).some(s => s.id === 'late'), true);
});
test('pending, absent, cancelled sessions do not charge; presence charges once', () => {
  const state = fixture();
  const a = find(state, 'a', '2026-11-03');
  const b = find(state, 'a', '2026-11-05');
  const c = find(state, 'a', '2026-11-10');
  setAttendance(state, a.id, 'an', 'present');
  setAttendance(state, a.id, 'an', 'present');
  setAttendance(state, b.id, 'an', 'absent');
  setAttendance(state, c.id, 'an', 'present'); c.status = 'cancelled';
  const bill = computeInvoice(state, 'an', '2026-11');
  assert.equal(bill.lines.length, 1); assert.equal(bill.total, 120000);
});
test('presence captures rate so future price changes preserve historical charge', () => {
  const state = fixture();
  const a = find(state, 'a', '2026-11-03');
  setAttendance(state, a.id, 'an', 'present');
  state.classes.find(c => c.id === 'a').rate = 200000;
  setAttendance(state, a.id, 'an', 'absent');
  setAttendance(state, a.id, 'an', 'present');
  assert.equal(computeInvoice(state, 'an', '2026-11').total, 120000);
});
test('makeup marks source absent and charges home class rate on attendance', () => {
  const state = fixture();
  const source = find(state, 'a', '2026-11-03');
  const target = find(state, 'b', '2026-11-06');
  setAttendance(state, source.id, 'an', 'present');
  addMakeup(state, source.id, 'an', target.id);
  assert.equal(source.attendance.an.status, 'absent');
  assert.equal(computeInvoice(state, 'an', '2026-11').total, 0);
  setAttendance(state, target.id, 'an', 'present');
  assert.equal(target.attendance.an.rate, 120000);
  assert.equal(computeInvoice(state, 'an', '2026-11').total, 120000);
  assert.equal(rosterForSession(state, target).filter(s => s.id === 'an').length, 1);
  validateState(state);
});
test('makeup charges in actual month and cannot be duplicated', () => {
  const state = fixture(); generateSessions(state, '2026-12');
  const source = find(state, 'a', '2026-11-26');
  const target = find(state, 'b', '2026-12-04');
  addMakeup(state, source.id, 'an', target.id);
  assert.throws(() => addMakeup(state, source.id, 'an', find(state, 'b', '2026-12-07').id), /đã có lịch/);
  assert.throws(() => setAttendance(state, source.id, 'an', 'present'), /đã có lịch/);
  setAttendance(state, target.id, 'an', 'present');
  assert.equal(computeInvoice(state, 'an', '2026-11').total, 0);
  assert.equal(computeInvoice(state, 'an', '2026-12').total, 120000);
});
test('cannot insert a duplicate member into a makeup roster', () => {
  const state = fixture();
  assert.throws(() => addMakeup(state, find(state, 'a', '2026-11-03').id, 'an', find(state, 'a', '2026-11-05').id), /đã có trong danh sách/);
});
test('remove pending makeup keeps absence and allows rescheduling', () => {
  const state = fixture(); const source = find(state, 'a', '2026-11-03'), target = find(state, 'b', '2026-11-06');
  addMakeup(state, source.id, 'an', target.id); removeMakeup(state, target.id, 'an');
  assert.equal(source.attendance.an.status, 'absent'); assert.equal(target.attendance.an, undefined);
  addMakeup(state, source.id, 'an', target.id); setAttendance(state, target.id, 'an', 'present');
  assert.throws(() => removeMakeup(state, target.id, 'an'), /đã điểm danh/);
});
test('notified invoices are snapshots, not silent rewrites; changes are detectable', () => {
  const state = fixture(); const session = find(state, 'a', '2026-11-03');
  setAttendance(state, session.id, 'an', 'present');
  const invoice = createInvoice(state, 'an', '2026-11'); invoice.notifiedAt = '2026-11-18T00:00:00Z';
  setAttendance(state, find(state, 'a', '2026-11-05').id, 'an', 'present');
  assert.equal(createInvoice(state, 'an', '2026-11').total, 120000); assert.equal(invoiceChanged(state, invoice), true);
});
test('draft invoices refresh and cannot duplicate student/month', () => {
  const state = fixture(); const invoice = createInvoice(state, 'an', '2026-11');
  setAttendance(state, find(state, 'a', '2026-11-03').id, 'an', 'present');
  assert.equal(createInvoice(state, 'an', '2026-11'), invoice); assert.equal(invoice.total, 120000); assert.equal(state.invoices.length, 1);
});
test('partial payments sum correctly and overpayment is rejected', () => {
  const state = fixture(); setAttendance(state, find(state, 'a', '2026-11-03').id, 'an', 'present');
  const invoice = createInvoice(state, 'an', '2026-11');
  recordPayment(invoice, 50000, '2026-11-18'); assert.equal(invoiceBalance(invoice), 70000);
  assert.throws(() => recordPayment(invoice, 80000, '2026-11-18'), /không vượt/);
  assert.throws(() => recordPayment(invoice, -1), /lớn hơn 0/);
  recordPayment(invoice, 70000, '2026-11-19'); assert.equal(invoiceBalance(invoice), 0); validateState(state);
});
test('validator rejects duplicate sessions, invalid rates and invoice tampering', () => {
  const state = fixture(); validateState(state);
  const copy = structuredClone(state); copy.sessions.push({ ...copy.sessions[0], id: 'duplicate' });
  assert.throws(() => validateState(copy), /trùng ngày gốc/);
  state.classes[0].rate = -1; assert.throws(() => validateState(state), /Đơn giá/); state.classes[0].rate = 120000;
  const invoice = createInvoice(state, 'an', '2026-11'); invoice.total = 1;
  assert.throws(() => validateState(state), /không khớp/);
});
test('empty and deterministic demo datasets validate', () => {
  validateState(emptyState()); const state = demoState(); validateState(state);
  assert.equal(state.students.length, 10); assert.equal(state.invoices.length, 10); assert.deepEqual(state, demoState());
  assert.equal(state.sessions.find(s => s.originalDate === '2026-11-23' && s.classId === 'lop_b').date, '2026-11-24');
});

test('explicit revision preserves payments and requires a new notification', () => {
  const state = fixture(); const first = find(state, 'a', '2026-11-03'), second = find(state, 'a', '2026-11-05');
  setAttendance(state, first.id, 'an', 'present');
  const invoice = createInvoice(state, 'an', '2026-11'); recordPayment(invoice, 50000, '2026-11-18'); invoice.notifiedAt = '2026-11-18T00:00:00Z';
  setAttendance(state, second.id, 'an', 'present'); reviseInvoice(state, invoice.id);
  assert.equal(invoice.total, 240000); assert.equal(invoice.notifiedAt, null); assert.equal(invoiceBalance(invoice), 190000);
  setAttendance(state, first.id, 'an', 'absent'); setAttendance(state, second.id, 'an', 'absent');
  assert.throws(() => reviseInvoice(state, invoice.id), /thấp hơn số đã thu/); assert.equal(invoice.total, 240000);
});
test('invalid months are rejected for billing and generation', () => {
  const state = fixture();
  assert.throws(() => computeInvoice(state, 'an', '2026-13'), /không hợp lệ/);
  assert.throws(() => generateSessions(state, '2026-13'), /không hợp lệ/);
});

test('signed adjustments validate and survive draft refresh and explicit revision', () => {
  const state = fixture(); const first = find(state, 'a', '2026-11-03'), second = find(state, 'a', '2026-11-05');
  setAttendance(state, first.id, 'an', 'present');
  const invoice = createInvoice(state, 'an', '2026-11');
  invoice.lines.push({sessionId: null, date: null, label: 'Giảm học phí', amount: -20000}); invoice.total -= 20000;
  validateState(state); assert.equal(invoiceChanged(state, invoice), false);
  createInvoice(state, 'an', '2026-11'); assert.equal(invoice.total, 100000); assert.equal(invoice.lines.length, 2);
  invoice.notifiedAt = '2026-11-18T00:00:00Z'; recordPayment(invoice, 50000, '2026-11-18');
  setAttendance(state, second.id, 'an', 'present'); reviseInvoice(state, invoice.id);
  assert.equal(invoice.total, 220000); assert.equal(invoice.lines.length, 3); assert.equal(invoiceBalance(invoice), 170000); assert.equal(invoice.notifiedAt, null); validateState(state);
});
test('invoice change detection notices equal-price session swaps and rescheduled dates', () => {
  const state = fixture(); const first = find(state, 'a', '2026-11-03'), second = find(state, 'a', '2026-11-05');
  setAttendance(state, first.id, 'an', 'present'); const invoice = createInvoice(state, 'an', '2026-11');
  first.date = '2026-11-04'; assert.equal(invoiceChanged(state, invoice), true);
  first.date = '2026-11-03'; setAttendance(state, first.id, 'an', 'absent'); setAttendance(state, second.id, 'an', 'present');
  assert.equal(invoiceChanged(state, invoice), true);
});
test('stopping a pupil preserves history and removes untouched future roster entries', () => {
  const state = fixture(); const past = find(state, 'a', '2026-11-03'), today = find(state, 'a', '2026-11-05'), future = find(state, 'a', '2026-11-10');
  const moved = find(state, 'a', '2026-11-12'); moved.originalDate = '2026-11-04';
  setAttendance(state, past.id, 'an', 'present');
  updateStudentEnrollment(state, 'an', { active: false }, '2026-11-05');
  assert.equal(state.students[0].endedAt, '2026-11-05');
  assert.equal(rosterForSession(state, today).some(s => s.id === 'an'), true);
  assert.equal(rosterForSession(state, future).some(s => s.id === 'an'), false);
  assert.equal(rosterForSession(state, moved).some(s => s.id === 'an'), false);
  assert.equal(past.attendance.an.status, 'present'); assert.equal(computeInvoice(state, 'an', '2026-11').total, 120000); validateState(state);
  assert.throws(() => updateStudentEnrollment(state, 'an', {classId: 'b'}), /giữ nguyên/);
});


const supplementary = (state, participants = [{ studentId: 'an', rate: 90000 }], extra = {}) => createSupplementarySession(state, { classId: 'a', title: 'Luyện tập riêng', date: '2026-11-03', start: '14:00', end: '15:00', participants, ...extra });

test('one-off supplementary session only includes selected pupils, never the whole context class', () => {
  const state = fixture(); state.students.push({id:'hoa',name:'Hoa',classId:'a',joinedAt:'2026-11-01',active:true});
  const session = supplementary(state);
  assert.equal(sessionIsSupplementary(session), true); assert.equal(sessionLabel(state, session), 'Luyện tập riêng');
  assert.deepEqual(rosterForSession(state, session).map(s=>s.id), ['an']);
  assert.equal(rosterForSession(state, session)[0].isSupplementary, true);
  assert.equal(session.attendance.an.status, 'pending'); validateState(state);
});
test('group supplementary rates default to each home rate and preserve custom attendance snapshots', () => {
  const state = fixture(); const session = supplementary(state, [{studentId:'an',rate:90000},{studentId:'binh'}]);
  assert.equal(session.extras[1].rate,130000);
  setAttendance(state,session.id,'an','present'); setAttendance(state,session.id,'binh','present');
  state.students[0].rate=300000; session.extras[0].rate=200000;
  setAttendance(state,session.id,'an','absent'); setAttendance(state,session.id,'an','present');
  assert.equal(computeInvoice(state,'an','2026-11').total,90000); assert.equal(computeInvoice(state,'binh','2026-11').total,130000);
  assert.match(computeInvoice(state,'an','2026-11').lines[0].label,/Luyện tập riêng/); validateState(state);
});
test('duplicate participants and invalid one-off options reject before mutating sessions', () => {
  const state=fixture(), count=state.sessions.length;
  assert.throws(()=>supplementary(state,[{studentId:'an'},{studentId:'an'}]),/trùng/);
  assert.throws(()=>supplementary(state,[]),/ít nhất/);
  assert.throws(()=>supplementary(state,[{studentId:'an',rate:-1}]),/không âm/);
  assert.throws(()=>supplementary(state,[{studentId:'missing'}]),/không tồn tại/);
  assert.equal(state.sessions.length,count);
});
test('regular extra attendance adds another class pupil without marking a source absence', () => {
  const state=fixture(), source=find(state,'a','2026-11-03'), target=find(state,'b','2026-11-06');
  setAttendance(state,source.id,'an','present');
  const extra=addSupplementaryStudent(state,target.id,'an',80000);
  assert.deepEqual(extra,{studentId:'an',rate:80000}); assert.equal(target.makeups.length,0); assert.equal(source.attendance.an.status,'present');
  assert.equal(rosterForSession(state,target).find(s=>s.id==='an').isSupplementary,true);
  assert.equal(computeInvoice(state,'an','2026-11').total,120000);
  setAttendance(state,target.id,'an','present'); assert.equal(computeInvoice(state,'an','2026-11').total,200000);
  assert.throws(()=>addSupplementaryStudent(state,target.id,'an'),/đã có/);
  assert.throws(()=>addSupplementaryStudent(state,target.id,'binh'),/thuộc lớp/); validateState(state);
});
test('supplementary pending, absent and cancelled attendance do not charge; free attendance is valid', () => {
  const state=fixture(), session=supplementary(state);
  assert.equal(computeInvoice(state,'an','2026-11').total,0);
  setAttendance(state,session.id,'an','absent'); assert.equal(computeInvoice(state,'an','2026-11').total,0);
  setAttendance(state,session.id,'an','present'); session.status='cancelled'; assert.equal(computeInvoice(state,'an','2026-11').total,0);
  assert.throws(()=>addSupplementaryStudent(state,session.id,'binh'),/đã hủy/);
  session.status='scheduled'; addSupplementaryStudent(state,session.id,'binh',0); setAttendance(state,session.id,'binh','present');
  assert.equal(computeInvoice(state,'binh','2026-11').total,0); assert.equal(computeInvoice(state,'binh','2026-11').lines.length,1); validateState(state);
});
test('recurrence and uniqueness treat supplementary sessions separately from a same-day regular lesson', () => {
  const state=fixture(); state.sessions=state.sessions.filter(s=>!(s.classId==='a'&&s.originalDate==='2026-11-03'));
  supplementary(state); supplementary(state,[{studentId:'binh'}],{title:'Nhóm luyện thêm',start:'15:00',end:'16:00'});
  assert.equal(generateSessions(state,'2026-11').length,1); assert.equal(generateSessions(state,'2026-11').length,0);
  assert.equal(state.sessions.filter(s=>s.classId==='a'&&s.originalDate==='2026-11-03').length,3); validateState(state);
});
test('supplementary removal preserves paid-attendance and makeup dependencies', () => {
  const state=fixture(), session=supplementary(state);
  setAttendance(state,session.id,'an','present'); assert.throws(()=>removeSupplementaryStudent(state,session.id,'an'),/có mặt/);
  setAttendance(state,session.id,'an','absent');
  const target=find(state,'b','2026-11-06'); target.makeups.push({studentId:'an',sourceSessionId:session.id});
  assert.throws(()=>removeSupplementaryStudent(state,session.id,'an'),/liên kết/); target.makeups=[];
  removeSupplementaryStudent(state,session.id,'an'); assert.equal(rosterForSession(state,session).length,0); assert.equal(session.attendance.an,undefined); validateState(state);
});
test('supplementary attendance cannot be confused with a makeup source or explicit target', () => {
  const state=fixture(), extra=supplementary(state), source=find(state,'a','2026-11-05'), target=find(state,'b','2026-11-06');
  assert.throws(()=>addMakeup(state,extra.id,'an',target.id),/bổ trợ/);
  assert.throws(()=>addMakeup(state,source.id,'an',extra.id),/ca học thường/);
  addSupplementaryStudent(state,target.id,'an');
  assert.throws(()=>addMakeup(state,target.id,'an',find(state,'b','2026-11-09').id),/bổ trợ/);
});
test('supplementary charges follow the actual rescheduled month and survive stopping enrollment', () => {
  const state=fixture(), session=supplementary(state); session.date='2026-12-01';
  updateStudentEnrollment(state,'an',{active:false},'2026-11-18');
  assert.equal(rosterForSession(state,session).length,1); setAttendance(state,session.id,'an','present');
  assert.equal(computeInvoice(state,'an','2026-11').total,0); assert.equal(computeInvoice(state,'an','2026-12').total,90000); validateState(state);
});
test('named monthly charges create an invoice independently of attendance and validate dates/amounts', () => {
  const state=fixture(); const invoice=addInvoiceCharge(state,'an','2026-12',{label:'Tài liệu tháng 12',amount:50000,date:'2026-12-02'});
  assert.equal(invoice.total,50000); assert.equal(invoice.lines[0].kind,'charge'); assert.ok(invoice.lines[0].id); assert.equal(invoice.lines[0].sessionId,null);
  assert.deepEqual(invoiceTotals(invoice),{tuition:0,charges:50000,adjustments:0,total:50000}); validateState(state);
  assert.throws(()=>addInvoiceCharge(state,'an','2026-12',{label:'Sai tháng',amount:1,date:'2026-11-30'}),/thuộc tháng/);
  assert.throws(()=>addInvoiceCharge(state,'an','2026-12',{label:'Sai tiền',amount:0}),/lớn hơn 0/);
  assert.throws(()=>addInvoiceCharge(state,'an','2026-12',{label:'Sai tiền',amount:-1}),/lớn hơn 0/);
  assert.equal(invoice.lines.length,1);
});
test('adding charge preserves frozen tuition despite new attendance and later bulk invoice creation', () => {
  const state=fixture(), first=find(state,'a','2026-11-03'), second=find(state,'a','2026-11-05');
  setAttendance(state,first.id,'an','present'); const invoice=createInvoice(state,'an','2026-11'); invoice.notifiedAt='2026-11-18T00:00:00Z';
  setAttendance(state,second.id,'an','present'); addInvoiceCharge(state,'an','2026-11',{label:'Tài liệu',amount:30000});
  assert.equal(invoice.total,150000); assert.equal(invoice.notifiedAt,null); assert.equal(invoice.tuitionLocked,true);
  createInvoice(state,'an','2026-11'); assert.equal(invoice.total,150000); assert.equal(invoiceChanged(state,invoice),true);
  recordPayment(invoice,50000,'2026-11-18'); const lineId=invoice.lines.find(l=>l.kind==='charge').id;
  reviseInvoice(state,invoice.id); assert.equal(invoice.total,270000); assert.equal(invoice.tuitionLocked,false); assert.equal(invoiceBalance(invoice),220000);
  assert.equal(invoice.lines.find(l=>l.kind==='charge').id,lineId); validateState(state);
});
test('charge removal preserves partial payments and refuses removal below money received', () => {
  const state=fixture(); setAttendance(state,find(state,'a','2026-11-03').id,'an','present');
  const invoice=addInvoiceCharge(state,'an','2026-11',{label:'Học liệu',amount:30000}); const lineId=invoice.lines.find(l=>l.kind==='charge').id;
  recordPayment(invoice,140000,'2026-11-18'); invoice.notifiedAt='2026-11-18T00:00:00Z';
  assert.throws(()=>removeInvoiceCharge(state,invoice.id,lineId),/thấp hơn/); assert.equal(invoice.total,150000); assert.equal(invoice.lines.length,2);
  invoice.payments[0].amount=50000; removeInvoiceCharge(state,invoice.id,lineId);
  assert.equal(invoice.total,120000); assert.equal(invoiceBalance(invoice),70000); assert.equal(invoice.notifiedAt,null); validateState(state);
});
test('invoice totals distinguish real attendance, named charges and legacy signed adjustments across refreshes', () => {
  const state=fixture(); setAttendance(state,find(state,'a','2026-11-03').id,'an','present');
  const invoice=addInvoiceCharge(state,'an','2026-11',{label:'Tài liệu',amount:30000});
  invoice.lines.push({sessionId:null,date:null,label:'Giảm phí',amount:-10000}); invoice.total-=10000;
  assert.deepEqual(invoiceTotals(invoice),{tuition:120000,charges:30000,adjustments:-10000,total:140000});
  assert.equal(invoiceChanged(state,invoice),false); createInvoice(state,'an','2026-11');
  assert.deepEqual(invoiceTotals(invoice),{tuition:120000,charges:30000,adjustments:-10000,total:140000}); validateState(state);
});
test('validator rejects forged supplementary rosters and malformed or duplicate charge IDs', () => {
  const state=fixture(), session=supplementary(state); validateState(state);
  session.extras.push({...session.extras[0]}); assert.throws(()=>validateState(state),/bị trùng/); session.extras.pop();
  session.attendance.binh={status:'pending'}; assert.throws(()=>validateState(state),/đã chọn/); delete session.attendance.binh;
  const invoice=addInvoiceCharge(state,'an','2026-11',{label:'Tài liệu',amount:30000}); const line=invoice.lines[0];
  invoice.lines.push({...line}); invoice.total+=line.amount; assert.throws(()=>validateState(state),/Mã khoản thu bị trùng/); invoice.lines.pop(); invoice.total-=line.amount;
  line.amount=-30000; invoice.total=-30000; assert.throws(()=>validateState(state),/không hợp lệ/);
});

test('overflowing monthly charge does not create or mutate an invoice', () => {
  const state=fixture(); setAttendance(state,find(state,'a','2026-11-03').id,'an','present');
  assert.throws(()=>addInvoiceCharge(state,'an','2026-11',{label:'Quá lớn',amount:Number.MAX_SAFE_INTEGER}),/vượt giới hạn/);
  assert.equal(state.invoices.length,0);
});

const weeklyOptions=(overrides={})=>({mode:'private',classId:'a',title:'Phụ đạo An Chủ nhật',days:[7],start:'14:00',end:'15:30',startDate:'2026-11-18',participants:[{studentId:'an',rate:90000}],...overrides});
test('weekly Sunday plan creates only remaining Sundays and future months for the selected pupil',()=>{
 const s=fixture(),p=createSupplementaryPlan(s,weeklyOptions());
 generateSessions(s,'2026-11');
 let xs=s.sessions.filter(x=>x.planId===p.id);
 assert.deepEqual(xs.map(x=>x.date),['2026-11-22','2026-11-29']);
 assert.deepEqual(rosterForSession(s,xs[0]).map(x=>x.id),['an']);
 assert.equal(s.students.find(x=>x.id==='an').classId,'a');
 assert.equal(computeInvoice(s,'an','2026-11').total,0);
 setAttendance(s,xs[0].id,'an','present');assert.equal(computeInvoice(s,'an','2026-11').total,90000);
 generateSessions(s,'2026-12');assert.equal(s.sessions.filter(x=>x.planId===p.id&&x.date.startsWith('2026-12')).length,4);
 validateState(s);
});
test('weekly regeneration preserves moved and cancelled occurrences without creating duplicates',()=>{
 const s=fixture(),p=createSupplementaryPlan(s,weeklyOptions());generateSessions(s,'2026-11');
 const xs=s.sessions.filter(x=>x.planId===p.id);xs[0].date='2026-12-01';xs[1].status='cancelled';
 generateSessions(s,'2026-11');generateSessions(s,'2026-12');generateSessions(s,'2026-11');
 assert.equal(s.sessions.filter(x=>x.planId===p.id&&x.originalDate==='2026-11-22').length,1);
 assert.equal(s.sessions.find(x=>x.id===xs[0].id).date,'2026-12-01');
 assert.equal(s.sessions.find(x=>x.id===xs[1].id).status,'cancelled');validateState(s);
});
test('weekly plans honor end dates and stopped student enrollment',()=>{
 const s=fixture(),p=createSupplementaryPlan(s,weeklyOptions({startDate:'2026-11-01',endDate:'2026-11-22'}));
 updateStudentEnrollment(s,'an',{active:false},'2026-11-15');generateSessions(s,'2026-11');
 assert.deepEqual(s.sessions.filter(x=>x.planId===p.id).map(x=>x.date),['2026-11-01','2026-11-08','2026-11-15']);
 generateSessions(s,'2026-12');assert.equal(s.sessions.filter(x=>x.planId===p.id&&x.date.startsWith('2026-12')).length,0);validateState(s);
});
test('weekly fixed class join follows host reschedules and charges its own rate exactly once',()=>{
 const s=fixture(),p=createSupplementaryPlan(s,weeklyOptions({mode:'join',classId:'b',days:[5],endDate:'2026-11-30'}));
 const host=find(s,'b','2026-11-20');host.date='2026-11-21';generateSessions(s,'2026-11');generateSessions(s,'2026-11');
 assert.equal(host.extras.filter(x=>x.studentId==='an').length,1);assert.equal(host.extras[0].planId,p.id);
 assert.deepEqual(rosterForSession(s,host).map(x=>x.id).sort(),['an','binh']);
 setAttendance(s,host.id,'an','present');assert.equal(computeInvoice(s,'an','2026-11').total,90000);validateState(s);
});
test('removing one fixed join occurrence is remembered when generating again',()=>{
 const s=fixture(),p=createSupplementaryPlan(s,weeklyOptions({mode:'join',classId:'b',days:[5]}));generateSessions(s,'2026-11');
 const target=find(s,'b','2026-11-20');removeSupplementaryStudent(s,target.id,'an');generateSessions(s,'2026-11');
 assert.equal(target.extras.some(x=>x.studentId==='an'),false);assert.equal(find(s,'b','2026-11-27').extras[0].planId,p.id);validateState(s);
});
test('stopping weekly private plans cancels only untouched upcoming dates and retains past billing',()=>{
 const s=fixture(),p=createSupplementaryPlan(s,weeklyOptions({startDate:'2026-11-01'}));generateSessions(s,'2026-11');
 const first=s.sessions.find(x=>x.planId===p.id);setAttendance(s,first.id,'an','present');first.status='completed';createInvoice(s,'an','2026-11');
 const moved=s.sessions.find(x=>x.planId===p.id&&x.originalDate==='2026-11-22');moved.date='2026-11-23';
 stopSupplementaryPlan(s,p.id,'2026-11-18');generateSessions(s,'2026-11');generateSessions(s,'2026-12');
 assert.equal(s.sessions.find(x=>x.id===first.id).status,'completed');assert.equal(computeInvoice(s,'an','2026-11').total,90000);
 assert.equal(moved.status,'scheduled');assert.equal(s.sessions.find(x=>x.planId===p.id&&x.originalDate==='2026-11-29').status,'cancelled');
 assert.equal(s.sessions.some(x=>x.planId===p.id&&x.date.startsWith('2026-12')),false);validateState(s);
});
test('stopping fixed joins removes pending future participants without touching regular pupils or paid records',()=>{
 const s=fixture(),p=createSupplementaryPlan(s,weeklyOptions({mode:'join',classId:'b',days:[5]}));generateSessions(s,'2026-11');
 const attended=find(s,'b','2026-11-20');setAttendance(s,attended.id,'an','present');createInvoice(s,'an','2026-11');
 stopSupplementaryPlan(s,p.id,'2026-11-18');generateSessions(s,'2026-11');
 assert.equal(attended.attendance.an.status,'present');assert.equal(find(s,'b','2026-11-27').extras.some(x=>x.studentId==='an'),false);
 assert.ok(find(s,'b','2026-11-27').attendance.binh);assert.equal(s.invoices[0].total,90000);validateState(s);
});
test('invalid weekly data rejects safely and old backups without plans remain valid',()=>{
 const s=fixture();delete s.supplementaryPlans;validateState(s);
 assert.throws(()=>createSupplementaryPlan(s,weeklyOptions({days:[]})));
 assert.throws(()=>createSupplementaryPlan(s,weeklyOptions({endDate:'2026-11-01'})));
 assert.throws(()=>createSupplementaryPlan(s,weeklyOptions({mode:'join',classId:'a',days:[2]})));
 assert.throws(()=>createSupplementaryPlan(s,weeklyOptions({days:[2],start:'18:00',end:'19:00'})),/Trùng/);
 assert.equal(s.supplementaryPlans,undefined);
 const p=createSupplementaryPlan(s,weeklyOptions());generateSessions(s,'2026-11');
 const clone=structuredClone(s.sessions.find(x=>x.planId===p.id));clone.id='duplicate-plan-date';s.sessions.push(clone);assert.throws(()=>validateState(s),/bị trùng/);
});

test('moved weekly occurrence occupying a future month slot is not generated twice on that actual day',()=>{
 const s=fixture(),p=createSupplementaryPlan(s,weeklyOptions());generateSessions(s,'2026-11');
 const moved=s.sessions.find(x=>x.planId===p.id&&x.originalDate==='2026-11-22');moved.date='2026-12-06';
 generateSessions(s,'2026-12');generateSessions(s,'2026-12');
 assert.equal(s.sessions.filter(x=>x.planId===p.id&&x.date==='2026-12-06'&&x.status!=='cancelled').length,1);
 setAttendance(s,moved.id,'an','present');assert.equal(computeInvoice(s,'an','2026-12').total,90000);validateState(s);
});
test('duplicate fixed joins for the same pupil and weekday reject without adding another plan',()=>{
 const s=fixture();createSupplementaryPlan(s,weeklyOptions({mode:'join',classId:'b',days:[5]}));
 assert.throws(()=>createSupplementaryPlan(s,weeklyOptions({mode:'join',classId:'b',days:[5],title:'Duplicate'})),/trùng/);
 assert.equal(s.supplementaryPlans.length,1);validateState(s);
});


test('class start on the 18th excludes earlier recurring slots and is persisted',()=>{
 const s=emptyState(),result=saveClass(s,null,{name:'K1',days:[2,4],start:'17:30',end:'19:30',rate:100000,startDate:'2026-11-18'});generateSessions(s,'2026-11');
 assert.equal(result.class.startDate,'2026-11-18');assert.deepEqual(s.sessions.map(x=>x.date),['2026-11-19','2026-11-24','2026-11-26']);validateState(s);
});
test('correcting an old class start cleans empty wrong dates but preserves attendance and invoice history',()=>{
 const s=fixture(),old=s.classes.find(x=>x.id==='a'),recorded=find(s,'a','2026-11-03');setAttendance(s,recorded.id,'an','present');createInvoice(s,'an','2026-11');
 const invoice=JSON.stringify(s.invoices);const result=saveClass(s,'a',{...old,startDate:'2026-11-18'});
 assert.equal(result.removed,4);assert.equal(result.retained,1);assert.ok(s.sessions.some(x=>x.id===recorded.id));assert.equal(JSON.stringify(s.invoices),invoice);
 generateSessions(s,'2026-11');assert.equal(s.sessions.filter(x=>x.classId==='a'&&x.originalDate<'2026-11-18').length,1);validateState(s);
});
test('monthly pupil history contains actual main, makeup and named tutoring attendance with correct fees',()=>{
 const s=fixture(),regular=find(s,'a','2026-11-03');regular.topic='Phân số';setAttendance(s,regular.id,'an','present');
 const source=find(s,'a','2026-11-05'),target=find(s,'b','2026-11-06');addMakeup(s,source.id,'an',target.id);setAttendance(s,target.id,'an','present');
 const extra=createSupplementarySession(s,{classId:'a',title:'Phụ đạo An',date:'2026-11-08',start:'14:00',end:'15:00',participants:[{studentId:'an',rate:80000}]});setAttendance(s,extra.id,'an','present');
 const before=JSON.stringify(s),rows=studentMonthSessions(s,'an','2026-11'),attended=rows.filter(x=>x.status==='present');
 assert.deepEqual(attended.map(x=>x.kind),['regular','makeup','supplementary']);assert.equal(attended.reduce((n,x)=>n+x.amount,0),320000);assert.equal(attended[0].topic,'Phân số');assert.equal(attended[2].title,'Phụ đạo An');assert.equal(JSON.stringify(s),before);
 extra.date='2026-12-01';assert.equal(studentMonthSessions(s,'an','2026-12')[0].sessionId,extra.id);assert.equal(studentMonthSessions(s,'an','2026-11').some(x=>x.sessionId===extra.id),false);
});
test('named one-off class joins retain their distinct title in pupil history and invoices',()=>{
 const s=fixture(),target=find(s,'b','2026-11-06');addSupplementaryStudent(s,target.id,'an',80000,'Phụ đạo riêng An ghép B');setAttendance(s,target.id,'an','present');
 assert.equal(studentMonthSessions(s,'an','2026-11').find(x=>x.sessionId===target.id).title,'Phụ đạo riêng An ghép B');assert.match(computeInvoice(s,'an','2026-11').lines[0].label,/Phụ đạo riêng An ghép B/);validateState(s);
});

test('per-day class times generate correctly and old shared-time records stay compatible',()=>{
 const s=emptyState();
 const result=saveClass(s,null,{name:'K1',startDate:'2026-11-18',days:[1,5],slots:[{day:1,start:'17:00',end:'19:00'},{day:5,start:'18:00',end:'20:00'}],rate:100000});
 generateSessions(s,'2026-11');
 assert.deepEqual(s.sessions.map(x=>[x.date,x.start,x.end]),[['2026-11-20','18:00','20:00'],['2026-11-23','17:00','19:00'],['2026-11-27','18:00','20:00'],['2026-11-30','17:00','19:00']]);
 assert.equal(result.class.start,'17:00');validateState(s);
 assert.throws(()=>validateState({...s,classes:[{...s.classes[0],slots:[{day:1,start:'20:00',end:'19:00'}]}]}),/giờ|thứ/);
 assert.equal(fixture().classes[0].slots,undefined);validateState(fixture());
});
test('weekly private schedules support distinct daily times and joins follow the host timetable',()=>{
 const s=fixture();
 saveClass(s,'b',{...s.classes[1],startDate:'2026-11-01',slots:[{day:1,start:'17:00',end:'19:00'},{day:5,start:'18:00',end:'20:00'}]},'2026-11-01');
 const privatePlan=createSupplementaryPlan(s,{title:'Phụ đạo An',mode:'private',classId:'a',days:[6,7],slots:[{day:6,start:'14:00',end:'15:00'},{day:7,start:'15:00',end:'16:00'}],startDate:'2026-11-18',participants:[{studentId:'an',rate:180000}]});
 const join=createSupplementaryPlan(s,{title:'Học ghép An',mode:'join',classId:'b',days:[1,5],startDate:'2026-11-18',participants:[{studentId:'an',rate:90000}]});
 generateSessions(s,'2026-11');
 assert.equal(s.sessions.find(x=>x.planId===privatePlan.id&&x.date==='2026-11-21').start,'14:00');
 assert.equal(s.sessions.find(x=>x.planId===privatePlan.id&&x.date==='2026-11-22').start,'15:00');
 assert.equal(s.sessions.find(x=>x.date==='2026-11-23'&&x.classId==='b').start,'17:00');
 assert.ok(s.sessions.find(x=>x.date==='2026-11-23'&&x.classId==='b').extras.some(x=>x.planId===join.id));
 const count=s.sessions.length;generateSessions(s,'2026-11');assert.equal(s.sessions.length,count);validateState(s);
 assert.throws(()=>createSupplementaryPlan(s,{title:'Trùng thứ sáu',mode:'private',classId:'a',days:[5],start:'19:00',end:'20:30',startDate:'2026-11-18',participants:[{studentId:'an',rate:1}]}),/Trùng/);
});
test('editing a timetable only updates future untouched slots and preserves rescheduled and billed sessions',()=>{
 const s=fixture();const past=find(s,'b','2026-11-02'),changed=find(s,'b','2026-11-20'),marked=find(s,'b','2026-11-23');
 changed.start='19:00';changed.end='21:00';setAttendance(s,marked.id,'binh','present');createInvoice(s,'binh','2026-11');
 const result=saveClass(s,'b',{...s.classes[1],startDate:'2026-11-01',slots:[{day:1,start:'16:00',end:'18:00'},{day:5,start:'17:00',end:'19:00'}]},'2026-11-18');
 assert.equal(result.updated,2);assert.equal(past.start,'18:00');assert.equal(changed.start,'19:00');assert.equal(marked.start,'18:00');assert.equal(find(s,'b','2026-11-27').start,'17:00');assert.equal(find(s,'b','2026-11-30').start,'16:00');validateState(s);
});

test('unused records delete completely while referenced records archive without dangling links',()=>{
 const s=emptyState();s.classes.push({id:'unused',name:'Lớp nháp',days:[1],start:'08:00',end:'09:00',rate:1});
 assert.equal(deletionInfo(s,'class','unused').mode,'delete');deleteEntity(s,'class','unused','2026-11-18');assert.equal(s.classes.length,0);validateState(s);
 const f=fixture();f.students.push({id:'draft',name:'Cháu mới',classId:'a',joinedAt:'2026-12-01',active:true});
 assert.equal(deleteEntity(f,'student','draft','2026-11-18').mode,'delete');assert.ok(!f.students.some(x=>x.id==='draft'));
 const plan=createSupplementaryPlan(f,{title:'Lịch nháp',mode:'private',classId:'a',days:[7],start:'14:00',end:'15:00',startDate:'2026-12-01',participants:[{studentId:'an',rate:1}]});
 assert.equal(deleteEntity(f,'plan',plan.id,'2026-11-18').mode,'delete');validateState(f);
});
test('archiving and restoring a pupil keeps attendance, fees, notification and payments intact',()=>{
 const s=fixture(),past=find(s,'a','2026-11-03');setAttendance(s,past.id,'an','present');
 const i=createInvoice(s,'an','2026-11');i.notifiedAt='2026-11-18T01:00:00Z';recordPayment(i,50000,'2026-11-18');
 const before=structuredClone(i),snapshot=structuredClone(past.attendance.an);
 assert.equal(deleteEntity(s,'student','an','2026-11-18').mode,'archive');
 assert.deepEqual(i,before);assert.deepEqual(past.attendance.an,snapshot);assert.equal(invoiceBalance(i),70000);
 assert.ok(rosterForSession(s,past).some(x=>x.id==='an'));
 assert.ok(!rosterForSession(s,find(s,'a','2026-11-19')).some(x=>x.id==='an'));
 assert.equal(computeInvoice(s,'an','2026-11').total,120000);validateState(s);
 restoreEntity(s,'student','an','2026-11-18');assert.equal(s.students[0].active,true);assert.equal(s.students[0].endedAt,undefined);assert.ok(rosterForSession(s,find(s,'a','2026-11-19')).some(x=>x.id==='an'));assert.deepEqual(i,before);validateState(s);
});
test('class archival cancels empty future slots, retains exceptions and does not revive manual cancellations',()=>{
 const s=fixture(),changed=find(s,'a','2026-11-19'),manual=find(s,'a','2026-11-24'),empty=find(s,'a','2026-11-26');
 changed.start='16:00';changed.end='17:00';manual.status='cancelled';
 const before=s.sessions.length;deleteEntity(s,'class','a','2026-11-18');
 assert.equal(changed.status,'scheduled');assert.equal(empty.status,'cancelled');assert.equal(empty.archivedCancelBy,'class:a');assert.equal(manual.archivedCancelBy,undefined);
 generateSessions(s,'2026-12');assert.equal(s.sessions.filter(x=>x.classId==='a').length,before-s.sessions.filter(x=>x.classId==='b'&&x.date.startsWith('2026-11')).length);
 restoreEntity(s,'class','a','2026-11-18');assert.equal(empty.status,'scheduled');assert.equal(manual.status,'cancelled');assert.equal(changed.start,'16:00');validateState(s);
});
test('archiving recurring joins hides pending future extras and keeps host pupils and historical tuition',()=>{
 const s=fixture(),p=createSupplementaryPlan(s,{title:'An ghép',mode:'join',classId:'b',days:[5],startDate:'2026-11-01',participants:[{studentId:'an',rate:90000}]});generateSessions(s,'2026-11');
 const past=find(s,'b','2026-11-06'),future=find(s,'b','2026-11-20');setAttendance(s,past.id,'an','present');const invoice=createInvoice(s,'an','2026-11'),before=structuredClone(invoice);
 deleteEntity(s,'plan',p.id,'2026-11-18');assert.ok(!rosterForSession(s,future).some(x=>x.id==='an'));assert.ok(rosterForSession(s,future).some(x=>x.id==='binh'));assert.equal(future.status,'scheduled');assert.deepEqual(invoice,before);assert.equal(computeInvoice(s,'an','2026-11').total,90000);
 generateSessions(s,'2026-12');assert.ok(!s.sessions.some(x=>x.date.startsWith('2026-12')&&(x.extras||[]).some(e=>e.planId===p.id)));
 restoreEntity(s,'plan',p.id,'2026-11-18');assert.ok(rosterForSession(s,future).some(x=>x.id==='an'));validateState(s);
});
 test('overlapping pupil and private-plan archives only reopen when both are restored',()=>{
  const s=fixture(),p=createSupplementaryPlan(s,{title:'An riêng',mode:'private',classId:'a',days:[7],start:'14:00',end:'15:00',startDate:'2026-11-18',participants:[{studentId:'an',rate:200000}]});generateSessions(s,'2026-11');const future=s.sessions.find(x=>x.planId===p.id);
  deleteEntity(s,'student','an','2026-11-18');assert.equal(future.status,'cancelled');
  deleteEntity(s,'plan',p.id,'2026-11-18');restoreEntity(s,'student','an','2026-11-18');assert.equal(future.status,'cancelled');
  restoreEntity(s,'plan',p.id,'2026-11-18');assert.equal(future.status,'scheduled');assert.ok(rosterForSession(s,future).some(x=>x.id==='an'));validateState(s);
 });
 test('single-student absent session blocks completed status and reverts prior completed state',()=>{
  const s=fixture(),solo=find(s,'a','2026-11-03');
  setAttendance(s,solo.id,'an','present');
  setSessionCompleted(s,solo.id,true);
  assert.equal(solo.status,'completed');
  assert.equal(isSingleStudentAbsent(s,solo),false);
  // Marking the sole student absent reverts completed -> scheduled and blocks re-completing
  setAttendance(s,solo.id,'an','absent');
  assert.equal(solo.status,'scheduled');
  assert.equal(isSingleStudentAbsent(s,solo),true);
  assert.throws(()=>setSessionCompleted(s,solo.id,true),/1 học sinh/);
  assert.equal(solo.status,'scheduled');
  // Adding a second student lifts the 1-student restriction
  s.students.push({id:'chi',name:'Chi',classId:'a',joinedAt:'2026-11-01',active:true});
  setAttendance(s,solo.id,'chi','present');
  assert.equal(isSingleStudentAbsent(s,solo),false);
  setSessionCompleted(s,solo.id,true);
  assert.equal(solo.status,'completed');
  validateState(s);
 });
 test('pendingMonthlySchedule counts missing regular, private plan, and join plan slots without mutating state',()=>{
  const s=fixture();
  const snapshot=JSON.stringify(s);
  assert.deepEqual(pendingMonthlySchedule(s,'2026-11'),{sessions:0,joins:0,total:0});
  assert.deepEqual(pendingMonthlySchedule(s,'2026-12'),{sessions:18,joins:0,total:18});
  assert.equal(JSON.stringify(s),snapshot);
  createSupplementaryPlan(s,weeklyOptions({startDate:'2026-11-18'}));
  createSupplementaryPlan(s,weeklyOptions({mode:'join',classId:'b',days:[5],startDate:'2026-11-18',title:'An ghép B'}));
  assert.deepEqual(pendingMonthlySchedule(s,'2026-11'),{sessions:2,joins:2,total:4});
  assert.deepEqual(pendingMonthlySchedule(s,'2026-12'),{sessions:22,joins:4,total:26});
  assert.equal(generateSessions(s,'2026-11').length,2);
  assert.deepEqual(pendingMonthlySchedule(s,'2026-11'),{sessions:0,joins:0,total:0});
  assert.equal(generateSessions(s,'2026-12').length,22);
  assert.deepEqual(pendingMonthlySchedule(s,'2026-12'),{sessions:0,joins:0,total:0});
 });
