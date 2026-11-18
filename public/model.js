/** Shared tutoring domain. All mutations are synchronous; persist the complete state after a successful mutation. */
export const TIME_ZONE = 'Asia/Ho_Chi_Minh';
export const ATTENDANCE = ['pending', 'present', 'absent'];
export const SESSION_STATUS = ['scheduled', 'completed', 'cancelled'];
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH = /^\d{4}-\d{2}$/;
const TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const isDate = value => typeof value === 'string' && DATE.test(value) && !Number.isNaN(Date.parse(value + 'T12:00:00Z')) && new Date(value + 'T12:00:00Z').toISOString().slice(0, 10) === value;
const isMoney = value => Number.isSafeInteger(value) && value >= 0;
const fail = message => { throw new Error(message); };
const getSession = (state, value) => typeof value === 'string' ? state.sessions.find(x => x.id === value) : value;
const getStudent = (state, value) => state.students.find(x => x.id === value);
const sourceMakeups = (state, sourceSessionId, studentId) => state.sessions.filter(s => (s.makeups || []).some(m => m.sourceSessionId === sourceSessionId && m.studentId === studentId));

export function uid(prefix = 'id') {
  return prefix + '_' + (globalThis.crypto?.randomUUID?.() || Math.random().toString(36).slice(2) + Date.now().toString(36));
}
export function todayVN(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
  const find = type => parts.find(x => x.type === type).value;
  return `${find('year')}-${find('month')}-${find('day')}`;
}
export function monthOf(date = todayVN()) { return date.slice(0, 7); }
export function emptyState() {
  return { version: 1, classes: [], students: [], sessions: [], invoices: [], settings: { name: 'Lớp cô Yến', teacherName: 'Cô Yến', currency: 'VND', timezone: TIME_ZONE, billingMode: 'attendance' } };
}
function eligible(student, session) {
  return student.classId === session.classId && (student.joinedAt || '0000-01-01') <= session.originalDate && (!student.endedAt || student.endedAt >= session.date) && (student.active !== false || Boolean(student.endedAt));
}
/** Update a pupil without silently transferring their history to another class. Stopping is inclusive of the given date. */
export function updateStudentEnrollment(state, studentId, patch, effectiveDate = todayVN()) {
  const student = getStudent(state, studentId);
  if (!student) fail('Không tìm thấy học sinh.');
  if (!isDate(effectiveDate)) fail('Ngày thay đổi không hợp lệ.');
  if (patch.classId != null && patch.classId !== student.classId) fail('Lớp học chính được giữ nguyên để bảo toàn lịch sử. Hãy dùng học bù cho các buổi học ở lớp khác.');
  const next = { ...student, ...patch };
  if (next.active === false && (student.active !== false || !next.endedAt)) next.endedAt = effectiveDate;
  if (next.active !== false) delete next.endedAt;
  if (next.joinedAt && (!isDate(next.joinedAt) || (next.endedAt && next.endedAt < next.joinedAt))) fail('Ngày bắt đầu hoặc ngừng học không hợp lệ.');
  Object.keys(student).forEach(key => { if (!(key in next)) delete student[key]; });
  Object.assign(student, next);
  for (const session of state.sessions) {
    const attendance = session.attendance?.[studentId];
    const untouched = attendance?.status === 'pending' && attendance.rate == null && !attendance.submitted && !attendance.reviewed && !attendance.note;
    const isMakeup = (session.makeups || []).some(m => m.studentId === studentId);
    if (untouched && !isMakeup && !eligible(student, session)) delete session.attendance[studentId];
  }
  return student;
}
/** Returns student objects, with makeup and attendance metadata attached. */
export function rosterForSession(state, sessionOrId) {
  const session = getSession(state, sessionOrId);
  if (!session) return [];
  const captured = Object.keys(session.attendance || {});
  const makeupIds = (session.makeups || []).map(m => m.studentId);
  return state.students.filter(student => eligible(student, session) || captured.includes(student.id) || makeupIds.includes(student.id))
    .map(student => ({ ...student, isMakeup: makeupIds.includes(student.id), makeup: (session.makeups || []).find(m => m.studentId === student.id) || null, attendance: session.attendance?.[student.id] || { status: 'pending', submitted: false, reviewed: false, note: '' } }));
}
export function effectiveRate(state, studentId, sourceSessionId) {
  const student = getStudent(state, studentId);
  if (!student) fail('Không tìm thấy học sinh.');
  const source = sourceSessionId ? getSession(state, sourceSessionId) : null;
  const classId = source?.classId || student.classId;
  return student.rate ?? state.classes.find(c => c.id === classId)?.rate ?? 0;
}
export function generateSessions(state, month) {
  if (!MONTH.test(month) || !isDate(month + '-01')) fail('Tháng không hợp lệ.');
  const first = new Date(month + '-01T12:00:00Z');
  const days = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  const added = [];
  for (const cls of state.classes) {
    if (cls.active === false) continue;
    for (let day = 1; day <= days; day++) {
      const date = `${month}-${String(day).padStart(2, '0')}`;
      const weekday = new Date(date + 'T12:00:00Z').getUTCDay() || 7;
      if (!(cls.days || []).includes(weekday) || (cls.startDate && date < cls.startDate) || (cls.endDate && date > cls.endDate)) continue;
      if (state.sessions.some(s => s.classId === cls.id && s.originalDate === date)) continue;
      const session = { id: uid('buoi'), classId: cls.id, originalDate: date, date, start: cls.start, end: cls.end, status: 'scheduled', topic: '', homeworkAssigned: false, homework: '', attendance: {}, makeups: [] };
      for (const student of state.students.filter(s => eligible(s, session))) session.attendance[student.id] = { status: 'pending', submitted: false, reviewed: false, note: '' };
      state.sessions.push(session);
      added.push(session);
    }
  }
  state.sessions.sort((a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start));
  return added;
}
export function setAttendance(state, sessionId, studentId, status) {
  const session = getSession(state, sessionId);
  if (!session || !getStudent(state, studentId)) fail('Không tìm thấy buổi học hoặc học sinh.');
  if (!ATTENDANCE.includes(status)) fail('Trạng thái điểm danh không hợp lệ.');
  if (session.status === 'cancelled') fail('Buổi đã hủy không thể điểm danh.');
  if (!rosterForSession(state, session).some(s => s.id === studentId)) fail('Học sinh không có trong buổi học.');
  if (status !== 'absent' && sourceMakeups(state, sessionId, studentId).length) fail('Cháu đã có lịch học bù. Hãy xóa lịch bù trước khi đổi điểm danh buổi gốc.');
  session.attendance ||= {};
  const attendance = session.attendance[studentId] ||= { status: 'pending', submitted: false, reviewed: false, note: '' };
  const makeup = (session.makeups || []).find(m => m.studentId === studentId);
  if (makeup && status === 'present') {
    const source = getSession(state, makeup.sourceSessionId);
    if (source?.attendance?.[studentId]?.status !== 'absent') fail('Buổi học gốc phải được đánh dấu nghỉ.');
  }
  // Retain a prior rate if attendance is corrected, so changing current prices cannot rewrite history.
  if (status === 'present' && !isMoney(attendance.rate)) attendance.rate = effectiveRate(state, studentId, makeup?.sourceSessionId);
  attendance.status = status;
  return attendance;
}
export function addMakeup(state, sourceSessionId, studentId, targetSessionId) {
  const source = getSession(state, sourceSessionId);
  const target = getSession(state, targetSessionId);
  if (!source || !target || !getStudent(state, studentId)) fail('Không tìm thấy thông tin học bù.');
  if (source.id === target.id) fail('Buổi học bù phải khác buổi học gốc.');
  if (source.status === 'cancelled' || target.status === 'cancelled') fail('Không thể học bù ở buổi đã hủy.');
  if (!rosterForSession(state, source).some(s => s.id === studentId)) fail('Cháu không có trong buổi học gốc.');
  if ((source.makeups || []).some(m => m.studentId === studentId)) fail('Hãy chọn buổi học gốc, không chọn một buổi học bù khác.');
  if (sourceMakeups(state, sourceSessionId, studentId).length) fail('Buổi nghỉ này đã có lịch học bù.');
  if (rosterForSession(state, target).some(s => s.id === studentId)) fail('Cháu đã có trong danh sách của buổi học được chọn.');
  setAttendance(state, sourceSessionId, studentId, 'absent');
  target.makeups ||= [];
  const makeup = { studentId, sourceSessionId };
  target.makeups.push(makeup);
  target.attendance ||= {};
  target.attendance[studentId] = { status: 'pending', submitted: false, reviewed: false, note: '' };
  return makeup;
}
export function removeMakeup(state, targetSessionId, studentId) {
  const target = getSession(state, targetSessionId);
  const makeup = target?.makeups?.find(m => m.studentId === studentId);
  if (!makeup) fail('Không tìm thấy lịch học bù.');
  if (target.attendance?.[studentId]?.status === 'present') fail('Buổi học bù đã điểm danh có mặt. Hãy sửa điểm danh trước khi xóa.');
  target.makeups = target.makeups.filter(m => m !== makeup);
  delete target.attendance[studentId];
}
export function computeInvoice(state, studentId, month) {
  if (!getStudent(state, studentId) || !MONTH.test(month) || !isDate(month + '-01')) fail('Học sinh hoặc tháng không hợp lệ.');
  const lines = [];
  for (const session of state.sessions) {
    const attendance = session.attendance?.[studentId];
    if (monthOf(session.date) !== month || session.status === 'cancelled' || attendance?.status !== 'present') continue;
    const makeup = (session.makeups || []).find(m => m.studentId === studentId);
    const cls = state.classes.find(c => c.id === session.classId);
    const amount = isMoney(attendance.rate) ? attendance.rate : effectiveRate(state, studentId, makeup?.sourceSessionId);
    lines.push({ sessionId: session.id, date: session.date, label: `${cls?.name || 'Lớp học'}${makeup ? ' · Học bù' : ''}`, amount });
  }
  lines.sort((a, b) => a.date.localeCompare(b.date) || a.sessionId.localeCompare(b.sessionId));
  return { studentId, month, lines, total: lines.reduce((sum, line) => sum + line.amount, 0) };
}
export function createInvoice(state, studentId, month) {
  const existing = state.invoices.find(i => i.studentId === studentId && i.month === month);
  if (existing && (existing.notifiedAt || (existing.payments || []).length)) return existing;
  const computed = computeInvoice(state, studentId, month);
  if (existing) { preserveAdjustments(computed, existing); Object.assign(existing, computed); return existing; }
  const invoice = { id: uid('hocphi'), ...computed, notifiedAt: null, payments: [], createdAt: new Date().toISOString() };
  state.invoices.push(invoice);
  return invoice;
}
function preserveAdjustments(computed, invoice) {
  const adjustments = (invoice.lines || []).filter(line => line.sessionId == null).map(line => ({ ...line }));
  computed.lines.push(...adjustments);
  computed.total += adjustments.reduce((sum, line) => sum + line.amount, 0);
  if (!isMoney(computed.total)) fail('Tổng học phí sau điều chỉnh phải là số tiền không âm.');
  return computed;
}
export function reviseInvoice(state, invoiceId) {
  const invoice = state.invoices.find(i => i.id === invoiceId);
  if (!invoice) fail('Không tìm thấy phiếu học phí.');
  const computed = preserveAdjustments(computeInvoice(state, invoice.studentId, invoice.month), invoice);
  const received = (invoice.payments || []).reduce((sum, payment) => sum + payment.amount, 0);
  if (computed.total < received) fail('Học phí sau điều chỉnh thấp hơn số đã thu. Hãy xử lý khoản thu trước khi cập nhật phiếu.');
  Object.assign(invoice, computed, { notifiedAt: null, revisedAt: new Date().toISOString() });
  return invoice;
}
export function invoiceBalance(invoice) { return invoice.total - (invoice.payments || []).reduce((sum, p) => sum + p.amount, 0); }
export function recordPayment(invoice, amount, date = todayVN(), note = '') {
  if (!isMoney(amount) || amount === 0 || amount > invoiceBalance(invoice)) fail('Số tiền phải lớn hơn 0 và không vượt quá số còn phải thu.');
  if (!isDate(date)) fail('Ngày thu tiền không hợp lệ.');
  const payment = { id: uid('thu'), amount, date, note: String(note || '').slice(0, 1000) };
  invoice.payments.push(payment);
  return payment;
}
export function invoiceChanged(state, invoice) {
  const fresh = computeInvoice(state, invoice.studentId, invoice.month);
  const normalize = lines => lines.filter(line => line.sessionId != null).map(({ sessionId, date, label, amount }) => ({ sessionId, date, label, amount })).sort((a, b) => a.date.localeCompare(b.date) || a.sessionId.localeCompare(b.sessionId));
  return JSON.stringify(normalize(fresh.lines)) !== JSON.stringify(normalize(invoice.lines));
}
/** Throws a human-readable Error for malformed or inconsistent persisted data; returns true otherwise. */
export function validateState(state) {
  if (!state || typeof state !== 'object' || Array.isArray(state)) fail('Dữ liệu ứng dụng không hợp lệ.');
  for (const key of ['classes', 'students', 'sessions', 'invoices']) {
    if (!Array.isArray(state[key]) || state[key].length > 20000) fail(`Danh sách ${key} không hợp lệ hoặc quá lớn.`);
    const ids = new Set();
    for (const item of state[key]) { if (!item || typeof item.id !== 'string' || !item.id || item.id.length > 150 || ids.has(item.id)) fail(`Mã trong ${key} bị trùng hoặc không hợp lệ.`); ids.add(item.id); }
  }
  if (!state.settings || typeof state.settings !== 'object') fail('Thiếu thiết lập ứng dụng.');
  const classIds = new Set(state.classes.map(c => c.id));
  const studentIds = new Set(state.students.map(s => s.id));
  const sessionIds = new Set(state.sessions.map(s => s.id));
  for (const cls of state.classes) {
    if (typeof cls.name !== 'string' || !cls.name.trim() || cls.name.length > 200) fail('Tên lớp không hợp lệ.');
    if (!Array.isArray(cls.days) || !cls.days.length || new Set(cls.days).size !== cls.days.length || cls.days.some(d => !Number.isInteger(d) || d < 1 || d > 7)) fail('Ngày học trong tuần không hợp lệ.');
    if (!TIME.test(cls.start) || !TIME.test(cls.end) || cls.start >= cls.end) fail('Giờ kết thúc lớp phải sau giờ bắt đầu.');
    if (!isMoney(cls.rate)) fail('Đơn giá lớp phải là số tiền không âm.');
    for (const key of ['startDate', 'endDate']) if (cls[key] && !isDate(cls[key])) fail('Ngày mở hoặc kết thúc lớp không hợp lệ.');
  }
  for (const student of state.students) {
    if (!classIds.has(student.classId)) fail('Lớp của học sinh không tồn tại.');
    if (typeof student.name !== 'string' || !student.name.trim() || student.name.length > 200) fail('Tên học sinh không hợp lệ.');
    if (student.rate != null && !isMoney(student.rate)) fail('Đơn giá học sinh phải là số tiền không âm.');
    if (student.joinedAt && !isDate(student.joinedAt)) fail('Ngày bắt đầu học không hợp lệ.');
    if (student.endedAt && (!isDate(student.endedAt) || student.endedAt < student.joinedAt)) fail('Ngày nghỉ học không hợp lệ.');
  }
  const originalKeys = new Set(), makeupKeys = new Set();
  for (const session of state.sessions) {
    if (!classIds.has(session.classId) || !isDate(session.date) || !isDate(session.originalDate)) fail('Lớp hoặc ngày của buổi học không hợp lệ.');
    if (!TIME.test(session.start) || !TIME.test(session.end) || session.start >= session.end) fail('Giờ của buổi học không hợp lệ.');
    if (!SESSION_STATUS.includes(session.status)) fail('Trạng thái buổi học không hợp lệ.');
    const originalKey = session.classId + '|' + session.originalDate;
    if (originalKeys.has(originalKey)) fail('Buổi học bị trùng ngày gốc.');
    originalKeys.add(originalKey);
    if (!session.attendance || typeof session.attendance !== 'object' || Array.isArray(session.attendance)) fail('Bảng điểm danh không hợp lệ.');
    for (const [studentId, attendance] of Object.entries(session.attendance)) {
      if (!studentIds.has(studentId) || !attendance || !ATTENDANCE.includes(attendance.status)) fail('Điểm danh chứa học sinh hoặc trạng thái không hợp lệ.');
      if (attendance.rate != null && !isMoney(attendance.rate)) fail('Đơn giá điểm danh không hợp lệ.');
      if (attendance.status === 'present' && !isMoney(attendance.rate)) fail('Buổi có mặt phải lưu đơn giá tại thời điểm điểm danh.');
      if (attendance.submitted != null && typeof attendance.submitted !== 'boolean') fail('Trạng thái nộp bài không hợp lệ.');
      if (attendance.reviewed != null && typeof attendance.reviewed !== 'boolean') fail('Trạng thái nhận xét không hợp lệ.');
    }
    if (!Array.isArray(session.makeups)) fail('Danh sách học bù không hợp lệ.');
    const rosterKeys = new Set();
    for (const makeup of session.makeups) {
      if (!makeup || !studentIds.has(makeup.studentId) || !sessionIds.has(makeup.sourceSessionId) || makeup.sourceSessionId === session.id) fail('Liên kết học bù không hợp lệ.');
      const source = getSession(state, makeup.sourceSessionId);
      const key = makeup.sourceSessionId + '|' + makeup.studentId;
      if (makeupKeys.has(key) || rosterKeys.has(makeup.studentId)) fail('Buổi nghỉ hoặc học sinh bị xếp học bù trùng.');
      makeupKeys.add(key); rosterKeys.add(makeup.studentId);
      if (source.attendance?.[makeup.studentId]?.status !== 'absent') fail('Học bù phải liên kết với một buổi nghỉ.');
      if ((source.makeups || []).some(m => m.studentId === makeup.studentId)) fail('Không thể xếp học bù từ một buổi học bù.');
      if (!session.attendance[makeup.studentId]) fail('Thiếu điểm danh của học sinh học bù.');
      if (eligible(getStudent(state, makeup.studentId), session)) fail('Học sinh học bù đã có sẵn trong lớp.');
    }
  }
  const invoiceKeys = new Set();
  for (const invoice of state.invoices) {
    if (!studentIds.has(invoice.studentId) || !MONTH.test(invoice.month) || !isDate(invoice.month + '-01')) fail('Học sinh hoặc tháng của học phí không hợp lệ.');
    const key = invoice.studentId + '|' + invoice.month;
    if (invoiceKeys.has(key)) fail('Học phí tháng của học sinh bị trùng.');
    invoiceKeys.add(key);
    if (!Array.isArray(invoice.lines) || !Array.isArray(invoice.payments) || !isMoney(invoice.total)) fail('Chi tiết học phí không hợp lệ.');
    const lineKeys = new Set();
    for (const line of invoice.lines) {
      if (!line || typeof line.label !== 'string' || !line.label.trim() || line.label.length > 1000) fail('Nội dung học phí không hợp lệ.');
      if (line.sessionId == null) {
        if (!Number.isSafeInteger(line.amount) || line.amount === 0 || line.date != null) fail('Khoản điều chỉnh học phí không hợp lệ.');
      } else {
        if (!sessionIds.has(line.sessionId) || !isDate(line.date) || monthOf(line.date) !== invoice.month || !isMoney(line.amount) || lineKeys.has(line.sessionId)) fail('Buổi học trong phiếu học phí không hợp lệ hoặc bị trùng.');
        lineKeys.add(line.sessionId);
      }
    }
    if (invoice.lines.reduce((sum, line) => sum + line.amount, 0) !== invoice.total) fail('Tổng học phí không khớp với chi tiết.');
    const paymentIds = new Set();
    for (const payment of invoice.payments) {
      if (!payment || typeof payment.id !== 'string' || paymentIds.has(payment.id) || !isMoney(payment.amount) || payment.amount === 0 || !isDate(payment.date)) fail('Khoản thu học phí không hợp lệ.');
      paymentIds.add(payment.id);
    }
    if (invoiceBalance(invoice) < 0) fail('Tổng tiền thu vượt học phí.');
    if (invoice.notifiedAt && !Number.isFinite(Date.parse(invoice.notifiedAt))) fail('Ngày thông báo học phí không hợp lệ.');
  }
  return true;
}

export function demoState() {
  const state = emptyState();
  state.settings = { ...state.settings, teacherName: 'Cô Yến', demo: true };
  state.classes = [
    { id: 'lop_a', name: 'Toán 6 · Lớp A', subject: 'Toán lớp 6', color: '#3b8871', days: [2, 4], start: '17:30', end: '19:30', rate: 120000, startDate: '2026-11-01', active: true },
    { id: 'lop_b', name: 'Toán 7 · Lớp B', subject: 'Toán lớp 7', color: '#b68b43', days: [1, 5], start: '18:00', end: '20:00', rate: 150000, startDate: '2026-11-01', active: true },
    { id: 'lop_c', name: 'Toán 9 · Lớp C', subject: 'Ôn thi vào lớp 10', color: '#7e75a8', days: [3, 6], start: '17:30', end: '19:30', rate: 180000, startDate: '2026-11-01', active: true }
  ];
  const people = [
    ['an', 'Nguyễn Minh An', 'lop_a', 'Chị Hương', '090 000 0101'],
    ['linh', 'Trần Khánh Linh', 'lop_a', 'Anh Tuấn', '090 000 0102'],
    ['nam', 'Lê Hoàng Nam', 'lop_a', 'Chị Hà', '090 000 0103'],
    ['vy', 'Phạm Thảo Vy', 'lop_a', 'Chị Hạnh', '090 000 0104'],
    ['khang', 'Vũ Minh Khang', 'lop_b', 'Anh Dũng', '090 000 0105'],
    ['ngoc', 'Đỗ Bảo Ngọc', 'lop_b', 'Chị Lan', '090 000 0106'],
    ['phuc', 'Bùi Gia Phúc', 'lop_b', 'Anh Sơn', '090 000 0107'],
    ['han', 'Nguyễn Gia Hân', 'lop_c', 'Chị Thủy', '090 000 0108'],
    ['duc', 'Trần Minh Đức', 'lop_c', 'Anh Hùng', '090 000 0109'],
    ['chi', 'Lê Phương Chi', 'lop_c', 'Chị Vân', '090 000 0110']
  ];
  state.students = people.map(([id, name, classId, parentName, phone]) => ({ id, name, classId, parentName, phone, joinedAt: '2026-11-01', rate: null, active: true, note: '' }));
  generateSessions(state, '2026-11');
  // Stable IDs make demonstrations and UI links reproducible.
  for (const session of state.sessions) session.id = session.classId + '_' + session.originalDate;
  for (const session of state.sessions.filter(s => s.date < '2026-11-18')) {
    session.status = 'completed';
    session.topic = session.classId === 'lop_a' ? 'Phân số và các phép tính với phân số' : session.classId === 'lop_b' ? 'Biểu thức đại số và bài tập vận dụng' : 'Hệ phương trình bậc nhất hai ẩn';
    session.homeworkAssigned = true;
    session.homework = 'Hoàn thành bài 1–5 trong phiếu bài tập và gửi trước buổi học tiếp theo.';
    for (const student of rosterForSession(state, session)) {
      setAttendance(state, session.id, student.id, 'present');
      session.attendance[student.id].submitted = student.id !== 'nam';
      session.attendance[student.id].reviewed = student.id !== 'nam' && student.id !== 'chi';
    }
  }
  const source = state.sessions.find(s => s.classId === 'lop_a' && s.date === '2026-11-17');
  const target = state.sessions.find(s => s.classId === 'lop_b' && s.date === '2026-11-20');
  addMakeup(state, source.id, 'linh', target.id);
  const moved = state.sessions.find(s => s.classId === 'lop_b' && s.date === '2026-11-23');
  moved.date = '2026-11-24'; moved.start = '19:45'; moved.end = '21:15'; moved.rescheduleNote = 'Cô có việc gia đình, học bù sang tối thứ Ba.';
  const today = state.sessions.find(s => s.date === '2026-11-18');
  today.topic = 'Giải hệ phương trình bằng phương pháp thế';
  today.homework = 'Phiếu luyện tập số 4, bài 1–6';
  for (const student of state.students) createInvoice(state, student.id, '2026-11');
  for (const id of ['an', 'vy', 'khang', 'ngoc', 'han', 'duc']) {
    const invoice = state.invoices.find(i => i.studentId === id);
    invoice.notifiedAt = '2026-11-17T09:00:00.000Z';
    recordPayment(invoice, invoice.total, '2026-11-17', 'Chuyển khoản');
  }
  const partial = state.invoices.find(i => i.studentId === 'linh');
  partial.notifiedAt = '2026-11-17T09:00:00.000Z'; recordPayment(partial, 200000, '2026-11-17', 'Đóng trước một phần');
  state.invoices.find(i => i.studentId === 'nam').notifiedAt = '2026-11-17T09:00:00.000Z';
  for (const invoice of state.invoices) {
    invoice.id = 'hocphi_' + invoice.studentId + '_' + invoice.month;
    invoice.createdAt = '2026-11-17T09:00:00.000Z';
    invoice.payments.forEach((payment, index) => { payment.id = 'thu_' + invoice.studentId + '_' + index; });
  }
  validateState(state);
  return state;
}
