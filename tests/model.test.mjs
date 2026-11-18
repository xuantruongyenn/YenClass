import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyState, demoState, todayVN, generateSessions, rosterForSession, setAttendance, addMakeup, removeMakeup, computeInvoice, createInvoice, invoiceBalance, recordPayment, invoiceChanged, reviseInvoice, updateStudentEnrollment, validateState } from '../public/model.js';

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
