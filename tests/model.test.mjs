import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyState, demoState, todayVN, generateSessions, rosterForSession, setAttendance, addMakeup, removeMakeup, computeInvoice, createInvoice, invoiceBalance, recordPayment, invoiceChanged, reviseInvoice, updateStudentEnrollment, createSupplementarySession, addSupplementaryStudent, removeSupplementaryStudent, sessionIsSupplementary, sessionLabel, addInvoiceCharge, removeInvoiceCharge, invoiceTotals, validateState } from '../public/model.js';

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
