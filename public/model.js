/** Shared tutoring domain. All mutations are synchronous; persist the complete state after a successful mutation. */
export const TIME_ZONE = 'Asia/Ho_Chi_Minh';
export const ATTENDANCE = ['pending', 'present', 'absent'];
export const SESSION_STATUS = ['scheduled', 'completed', 'cancelled'];
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH = /^\d{4}-\d{2}$/;
const TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const isDate = value => typeof value === 'string' && DATE.test(value) && !Number.isNaN(Date.parse(value + 'T12:00:00Z')) && new Date(value + 'T12:00:00Z').toISOString().slice(0, 10) === value;
const isMoney = value => Number.isSafeInteger(value) && value >= 0;
const pendingAttendance = () => ({ status: 'pending', submitted: false, reviewed: false, note: '' });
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
  return { version: 1, classes: [], students: [], sessions: [], invoices: [], supplementaryPlans: [], settings: { name: 'Hofuda', teacherName: 'Giáo viên', currency: 'VND', timezone: TIME_ZONE, billingMode: 'attendance' } };
}
export function sessionIsSupplementary(session) { return session?.kind === 'supplementary'; }
export function sessionLabel(state, sessionOrId) {
  const session = getSession(state, sessionOrId);
  if (!session) return 'Buổi học';
  const name = state.classes.find(c => c.id === session.classId)?.name || 'Lớp học';
  return sessionIsSupplementary(session) ? (session.title?.trim() || 'Buổi bổ trợ · ' + name) : name;
}
/** Per-weekday times; records without slots keep their original shared time. */
export function classSlots(record) {
  return record?.slots || (record?.days || []).map(day=>({day,start:record.start,end:record.end}));
}
export function classSlot(record, dayOrDate) {
  const day=typeof dayOrDate==='number'?dayOrDate:(new Date(dayOrDate+'T12:00:00Z').getUTCDay()||7);
  return classSlots(record).find(slot=>slot.day===day);
}
function validateSlots(record) {
  if(record.slots==null)return;
  if(!Array.isArray(record.slots)||record.slots.length!==record.days.length||new Set(record.slots.map(x=>x?.day)).size!==record.days.length||record.slots.some(x=>!x||!record.days.includes(x.day)||!TIME.test(x.start)||!TIME.test(x.end)||x.start>=x.end))fail('Mỗi thứ học cần một giờ bắt đầu và kết thúc hợp lệ.');
}
const untouchedAttendance = a => !a || (a.status==='pending'&&a.rate==null&&!a.submitted&&!a.reviewed&&!a.note);
function archiveHidesStudent(state, student, session) {
  if(!untouchedAttendance(session.attendance?.[student.id])||session.date!==session.originalDate||session.topic||session.homework||session.homeworkAssigned||session.status==='completed')return false;
  const schedule=session.planId?(state.supplementaryPlans||[]).find(p=>p.id===session.planId):!sessionIsSupplementary(session)?state.classes.find(c=>c.id===session.classId):null;
  const slot=schedule&&classSlot(schedule,session.originalDate);
  if(slot&&(session.start!==slot.start||session.end!==slot.end))return false;
  if(student.archivedOn&&session.date>student.archivedOn)return true;
  const extra=(session.extras||[]).find(x=>x.studentId===student.id);
  const plan=extra?.planId&&(state.supplementaryPlans||[]).find(p=>p.id===extra.planId);
  return Boolean(plan?.archivedOn&&session.date>plan.archivedOn);
}
function eligible(student, session) {
  if (sessionIsSupplementary(session)) return false;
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
    const isExtra = (session.extras || []).some(extra => extra.studentId === studentId);
    if (untouched && !isMakeup && !isExtra && !eligible(student, session)) delete session.attendance[studentId];
  }
  return student;
}
/** Returns student objects, with makeup and attendance metadata attached. */
export function rosterForSession(state, sessionOrId) {
  const session = getSession(state, sessionOrId);
  if (!session) return [];
  const captured = Object.keys(session.attendance || {});
  const makeupIds = (session.makeups || []).map(m => m.studentId);
  const extraIds = (session.extras || []).map(extra => extra.studentId);
  return state.students.filter(student => !archiveHidesStudent(state,student,session) && (sessionIsSupplementary(session) ? extraIds.includes(student.id) : eligible(student, session) || captured.includes(student.id) || makeupIds.includes(student.id) || extraIds.includes(student.id)))
    .map(student => ({ ...student, isMakeup: makeupIds.includes(student.id), makeup: (session.makeups || []).find(m => m.studentId === student.id) || null, isSupplementary: extraIds.includes(student.id), extra: (session.extras || []).find(extra => extra.studentId === student.id) || null, attendance: session.attendance?.[student.id] || pendingAttendance() }));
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
      if (state.sessions.some(s => !sessionIsSupplementary(s) && s.classId === cls.id && s.originalDate === date)) continue;
      const slot=classSlot(cls,weekday);
      const session = { id: uid('buoi'), classId: cls.id, originalDate: date, date, start: slot.start, end: slot.end, status: 'scheduled', topic: '', homeworkAssigned: false, homework: '', attendance: {}, makeups: [] };
      for (const student of state.students.filter(s => eligible(s, session))) session.attendance[student.id] = { status: 'pending', submitted: false, reviewed: false, note: '' };
      state.sessions.push(session);
      added.push(session);
    }
  }
  added.push(...generateSupplementaryPlans(state, month));
  state.sessions.sort((a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start));
  return added;
}
/** Pure check for how many recurring sessions or fixed join slots are still missing for a month. */
export function pendingMonthlySchedule(state, month) {
  if (!MONTH.test(month) || !isDate(month + '-01')) return { sessions: 0, joins: 0, total: 0 };
  const first = new Date(month + '-01T12:00:00Z');
  const days = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  let sessions = 0, joins = 0;
  const newRegularKeys = new Set();
  for (const cls of state.classes) {
    if (cls.active === false) continue;
    for (let day = 1; day <= days; day++) {
      const date = `${month}-${String(day).padStart(2, '0')}`;
      const weekday = new Date(date + 'T12:00:00Z').getUTCDay() || 7;
      if (!(cls.days || []).includes(weekday) || (cls.startDate && date < cls.startDate) || (cls.endDate && date > cls.endDate)) continue;
      if (state.sessions.some(s => !sessionIsSupplementary(s) && s.classId === cls.id && s.originalDate === date)) continue;
      sessions++;
      newRegularKeys.add(cls.id + '|' + date);
    }
  }
  const plannedJoinKeys = new Set();
  for (const plan of state.supplementaryPlans || []) {
    if (plan.active === false) continue;
    for (let day = 1; day <= days; day++) {
      const date = `${month}-${String(day).padStart(2, '0')}`;
      const weekday = new Date(date + 'T12:00:00Z').getUTCDay() || 7;
      if (date < plan.startDate || (plan.endDate && date > plan.endDate) || !plan.days.includes(weekday)) continue;
      const participants = plan.participants.filter(p => {
        const s = getStudent(state, p.studentId);
        return s && (!s.joinedAt || s.joinedAt <= date) && (!s.endedAt || s.endedAt >= date) && (s.active !== false || Boolean(s.endedAt));
      });
      if (!participants.length) continue;
      if (plan.mode === 'private') {
        const slot = classSlot(plan, weekday);
        if (state.sessions.some(s => s.planId === plan.id && (s.originalDate === date || (s.status !== 'cancelled' && s.date === date && s.start < slot.end && s.end > slot.start)))) continue;
        sessions++;
      } else {
        const existingTargets = state.sessions.filter(s => !sessionIsSupplementary(s) && s.classId === plan.classId && s.originalDate === date && s.status !== 'cancelled');
        for (const target of existingTargets) {
          for (const p of participants) {
            const key = target.id + '|' + p.studentId;
            if (plannedJoinKeys.has(key) || (target.skippedPlanParticipants || []).some(x => x.planId === plan.id && x.studentId === p.studentId) || rosterForSession(state, target).some(s => s.id === p.studentId)) continue;
            plannedJoinKeys.add(key);
            joins++;
          }
        }
        if (newRegularKeys.has(plan.classId + '|' + date)) {
          for (const p of participants) {
            const key = 'new:' + plan.classId + '|' + date + '|' + p.studentId;
            if (plannedJoinKeys.has(key)) continue;
            plannedJoinKeys.add(key);
            joins++;
          }
        }
      }
    }
  }
  return { sessions, joins, total: sessions + joins };
}
export function setAttendance(state, sessionId, studentId, status) {
  const session = getSession(state, sessionId);
  if (!session || !getStudent(state, studentId)) fail('Không tìm thấy buổi học hoặc học sinh.');
  if (!ATTENDANCE.includes(status)) fail('Trạng thái điểm danh không hợp lệ.');
  if (session.status === 'cancelled') fail('Buổi đã hủy không thể điểm danh.');
  if (!rosterForSession(state, session).some(s => s.id === studentId)) fail('Học sinh không có trong buổi học.');
  if (status !== 'absent' && sourceMakeups(state, sessionId, studentId).length) fail('Học sinh đã có lịch học bù. Hãy xóa lịch bù trước khi đổi điểm danh buổi gốc.');
  session.attendance ||= {};
  const attendance = session.attendance[studentId] ||= { status: 'pending', submitted: false, reviewed: false, note: '' };
  const makeup = (session.makeups || []).find(m => m.studentId === studentId);
  if (makeup && status === 'present') {
    const source = getSession(state, makeup.sourceSessionId);
    if (source?.attendance?.[studentId]?.status !== 'absent') fail('Buổi học gốc phải được đánh dấu nghỉ.');
  }
  // Retain a prior rate if attendance is corrected, so changing current prices cannot rewrite history.
  if (status === 'present' && !isMoney(attendance.rate)) {
    const extra = (session.extras || []).find(entry => entry.studentId === studentId);
    attendance.rate = extra ? extra.rate : effectiveRate(state, studentId, makeup?.sourceSessionId);
  }
  attendance.status = status;
  if (status === 'absent' && session.status === 'completed' && isSingleStudentAbsent(state, session)) {
    session.status = 'scheduled';
  }
  return attendance;
}
export function isSingleStudentAbsent(state, sessionOrId) {
  const session = getSession(state, sessionOrId);
  if (!session) return false;
  const roster = rosterForSession(state, session);
  return roster.length === 1 && session.attendance?.[roster[0].id]?.status === 'absent';
}
export function setSessionCompleted(state, sessionId, completed) {
  const session = getSession(state, sessionId);
  if (!session) fail('Không tìm thấy buổi học.');
  if (session.status === 'cancelled') return session;
  if (completed && isSingleStudentAbsent(state, session)) {
    fail('Buổi học chỉ có 1 học sinh và học sinh đã nghỉ, không thể lưu trạng thái Đã dạy.');
  }
  session.status = completed ? 'completed' : 'scheduled';
  return session;
}
export function addMakeup(state, sourceSessionId, studentId, targetSessionId) {
  const source = getSession(state, sourceSessionId);
  const target = getSession(state, targetSessionId);
  if (!source || !target || !getStudent(state, studentId)) fail('Không tìm thấy thông tin học bù.');
  if(getStudent(state,studentId).archivedAt)fail('Khôi phục học sinh trước khi xếp lịch học bù mới.');
  if (source.id === target.id) fail('Buổi học bù phải khác buổi học gốc.');
  if (sessionIsSupplementary(source) || (source.extras || []).some(extra => extra.studentId === studentId)) fail('Buổi học bổ trợ không dùng làm buổi nghỉ gốc để xếp học bù.');
  if (sessionIsSupplementary(target)) fail('Hãy chọn ca học thường để xếp học bù. Buổi bổ trợ có danh sách học sinh riêng.');
  if (source.status === 'cancelled' || target.status === 'cancelled') fail('Không thể học bù ở buổi đã hủy.');
  if (!rosterForSession(state, source).some(s => s.id === studentId)) fail('Học sinh không có trong buổi học gốc.');
  if ((source.makeups || []).some(m => m.studentId === studentId)) fail('Hãy chọn buổi học gốc, không chọn một buổi học bù khác.');
  if (sourceMakeups(state, sourceSessionId, studentId).length) fail('Buổi nghỉ này đã có lịch học bù.');
  if (rosterForSession(state, target).some(s => s.id === studentId)) fail('Học sinh đã có trong danh sách của buổi học được chọn.');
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
/** Add optional attendance to another class without linking it to a missed lesson. */
export function addSupplementaryStudent(state, targetSessionId, studentId, rate, title = '') {
  const target = getSession(state, targetSessionId), student = getStudent(state, studentId);
  if (!target || !student) fail('Không tìm thấy buổi học hoặc học sinh.');
  if(student.archivedOn&&target.date>student.archivedOn)fail('Khôi phục học sinh trước khi xếp phụ đạo mới.');
  if (target.status === 'cancelled') fail('Không thể thêm học sinh vào buổi đã hủy.');
  if (!sessionIsSupplementary(target) && student.classId === target.classId) fail('Học sinh thuộc lớp này; hãy điểm danh trong danh sách học sinh của lớp.');
  if (rosterForSession(state, target).some(entry => entry.id === studentId)) fail('Học sinh đã có trong danh sách của buổi học.');
  const amount = rate == null ? effectiveRate(state, studentId) : rate;
  if (!isMoney(amount)) fail('Đơn giá buổi bổ trợ phải là số tiền không âm.');
  if(typeof title!=='string'||title.length>200)fail('Tên lịch phụ đạo không hợp lệ.');
  const extra = { studentId, rate: amount };
  if(title.trim())extra.title=title.trim();
  target.extras ||= [];
  target.extras.push(extra);
  target.attendance ||= {};
  target.attendance[studentId] = pendingAttendance();
  return extra;
}
export function removeSupplementaryStudent(state, targetSessionId, studentId) {
  const target = getSession(state, targetSessionId);
  if (!target?.extras?.some(extra => extra.studentId === studentId)) fail('Không tìm thấy học sinh bổ trợ trong buổi học.');
  if (target.attendance?.[studentId]?.status === 'present') fail('Học sinh đã được điểm danh có mặt. Hãy sửa điểm danh trước khi bỏ khỏi buổi bổ trợ.');
  if (sourceMakeups(state, target.id, studentId).length || (target.makeups || []).some(m => m.studentId === studentId)) fail('Học sinh đang liên kết với lịch học bù. Hãy xử lý lịch bù trước khi bỏ khỏi buổi.');
  const recurring=target.extras.find(extra=>extra.studentId===studentId)?.planId;
  if(recurring){target.skippedPlanParticipants ||= [];if(!target.skippedPlanParticipants.some(x=>x.planId===recurring&&x.studentId===studentId))target.skippedPlanParticipants.push({planId:recurring,studentId});}
  target.extras = target.extras.filter(extra => extra.studentId !== studentId);
  delete target.attendance[studentId];
}
export function createSupplementarySession(state, options) {
  if (!options || !state.classes.some(c => c.id === options.classId)) fail('Chọn lớp làm thông tin cho buổi bổ trợ.');
  if (!isDate(options.date) || !TIME.test(options.start) || !TIME.test(options.end) || options.start >= options.end) fail('Ngày hoặc giờ buổi bổ trợ không hợp lệ.');
  if (!Array.isArray(options.participants) || !options.participants.length) fail('Chọn ít nhất một học sinh cho buổi bổ trợ.');
  if (options.title != null && (typeof options.title !== 'string' || options.title.length > 200)) fail('Tên buổi bổ trợ không hợp lệ.');
  const ids = new Set(), extras = [];
  for (const participant of options.participants) {
    if (!participant || !getStudent(state, participant.studentId) || ids.has(participant.studentId)) fail('Học sinh bổ trợ không tồn tại hoặc bị chọn trùng.');
    ids.add(participant.studentId);
    const rate = participant.rate == null ? effectiveRate(state, participant.studentId) : participant.rate;
    if (!isMoney(rate)) fail('Đơn giá buổi bổ trợ phải là số tiền không âm.');
    extras.push({ studentId: participant.studentId, rate });
  }
  const session = { id: uid('botro'), kind: 'supplementary', title: options.title?.trim() || '', classId: options.classId, originalDate: options.date, date: options.date, start: options.start, end: options.end, status: 'scheduled', topic: String(options.topic || ''), homeworkAssigned: false, homework: '', attendance: Object.fromEntries(extras.map(extra => [extra.studentId, pendingAttendance()])), makeups: [], extras };
  state.sessions.push(session);
  state.sessions.sort((a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start));
  return session;
}
/** Weekly supplementary schedules are optional so existing saved classroom data remains valid. */
function validSupplementaryPlan(state, plan) {
  if (!plan || typeof plan.id !== 'string' || !plan.id || plan.id.length > 150) fail('Mã lịch phụ đạo không hợp lệ.');
  const cls = state.classes.find(c => c.id === plan.classId);
  if (!cls || !['private','join'].includes(plan.mode)) fail('Lớp hoặc hình thức phụ đạo cố định không hợp lệ.');
  if (typeof plan.title !== 'string' || !plan.title.trim() || plan.title.length > 200) fail('Nhập tên lịch phụ đạo cố định.');
  if (!Array.isArray(plan.days) || !plan.days.length || new Set(plan.days).size !== plan.days.length || plan.days.some(d => !Number.isInteger(d) || d < 1 || d > 7)) fail('Chọn ít nhất một thứ học hợp lệ.');
  validateSlots(plan);
  if (!TIME.test(plan.start) || !TIME.test(plan.end) || plan.start >= plan.end) fail('Giờ phụ đạo không hợp lệ.');
  if (!isDate(plan.startDate) || (plan.endDate != null && (!isDate(plan.endDate) || plan.endDate < plan.startDate))) fail('Ngày bắt đầu hoặc kết thúc lịch phụ đạo không hợp lệ.');
  if (plan.active != null && typeof plan.active !== 'boolean') fail('Trạng thái lịch phụ đạo không hợp lệ.');
  if (!Array.isArray(plan.participants) || !plan.participants.length) fail('Chọn ít nhất một học sinh cho lịch phụ đạo.');
  const ids = new Set();
  for (const p of plan.participants) {
    const student = getStudent(state,p?.studentId);
    if (!student || ids.has(p.studentId) || !isMoney(p.rate)) fail('Học sinh hoặc đơn giá lịch phụ đạo không hợp lệ hay bị trùng.');
    if (plan.mode === 'join' && student.classId === plan.classId) fail('Học ghép cố định phải chọn học sinh thuộc lớp khác.');
    ids.add(p.studentId);
  }
  return true;
}
function weeklyOverlap(a,b) {
  return classSlots(a).some(x=>classSlots(b).some(y=>x.day===y.day&&x.start<y.end&&x.end>y.start)) &&
    (a.startDate || '0000-01-01') <= (b.endDate || '9999-12-31') && (b.startDate || '0000-01-01') <= (a.endDate || '9999-12-31');
}
export function createSupplementaryPlan(state, options) {
  const cls = state.classes.find(c=>c.id===options?.classId);
  const plan = {id:uid('lichpd'),mode:options?.mode || 'private',classId:options?.classId,title:typeof options?.title==='string'?options.title.trim():'',days:[...(options?.days || [])],start:options?.mode==='join'?cls?.start:options?.start,end:options?.mode==='join'?cls?.end:options?.end,startDate:options?.startDate,endDate:options?.endDate || null,active:true,participants:(options?.participants || []).map(p=>({studentId:p.studentId,rate:p.rate==null?effectiveRate(state,p.studentId):p.rate}))};
  plan.slots=plan.mode==='join'?classSlots(cls||{}).filter(x=>plan.days.includes(x.day)).map(x=>({...x})):(options?.slots?.map(x=>({...x}))||classSlots(plan));
  if(plan.slots.length){plan.start=plan.slots[0].start;plan.end=plan.slots[0].end;}
  validSupplementaryPlan(state,plan);
  if (plan.mode==='join' && plan.days.some(d=>!cls.days.includes(d))) fail('Chọn thứ mà lớp học ghép có lịch học.');
  if(plan.mode==='join'&&(state.supplementaryPlans || []).some(p=>p.active!==false&&p.mode==='join'&&p.classId===plan.classId&&p.days.some(d=>plan.days.includes(d))&&p.startDate<=(plan.endDate||'9999-12-31')&&plan.startDate<=(p.endDate||'9999-12-31')&&p.participants.some(x=>plan.participants.some(y=>x.studentId===y.studentId))))fail('Học sinh đã có lịch học ghép cố định trùng thứ và thời gian áp dụng.');
  if (plan.mode==='private') {
    const conflict=state.classes.find(c=>c.active!==false&&weeklyOverlap(plan,c)) || (state.supplementaryPlans || []).find(p=>p.active!==false&&p.mode==='private'&&weeklyOverlap(plan,p));
    if(conflict)fail('Trùng ca cố định với '+(conflict.name || conflict.title)+'. Chọn thứ hoặc giờ khác.');
  }
  state.supplementaryPlans ||= [];
  state.supplementaryPlans.push(plan);
  return plan;
}
export function generateSupplementaryPlans(state, month) {
  if (!MONTH.test(month) || !isDate(month+'-01')) fail('Tháng không hợp lệ.');
  const lastDay=new Date(Date.UTC(Number(month.slice(0,4)),Number(month.slice(5)),0)).getUTCDate(),added=[];
  for(const plan of state.supplementaryPlans || []) {
    if(plan.active===false)continue;
    for(let day=1;day<=lastDay;day++) {
      const date=month+'-'+String(day).padStart(2,'0'),weekday=new Date(date+'T12:00:00Z').getUTCDay() || 7;
      if(date<plan.startDate || (plan.endDate&&date>plan.endDate) || !plan.days.includes(weekday))continue;
      const participants=plan.participants.filter(p=>{const s=getStudent(state,p.studentId);return s&&(!s.joinedAt||s.joinedAt<=date)&&(!s.endedAt||s.endedAt>=date)&&(s.active!==false||Boolean(s.endedAt));});
      if(!participants.length)continue;
      if(plan.mode==='private') {
        const slot=classSlot(plan,weekday);
        if(state.sessions.some(s=>s.planId===plan.id&&(s.originalDate===date||(s.status!=='cancelled'&&s.date===date&&s.start<slot.end&&s.end>slot.start))))continue;
        const created=createSupplementarySession(state,{classId:plan.classId,title:plan.title,date,start:slot.start,end:slot.end,participants});
        created.planId=plan.id;added.push(created);
      } else {
        for(const target of state.sessions.filter(s=>!sessionIsSupplementary(s)&&s.classId===plan.classId&&s.originalDate===date&&s.status!=='cancelled')) {
          for(const p of participants) {
            if((target.skippedPlanParticipants || []).some(x=>x.planId===plan.id&&x.studentId===p.studentId)||rosterForSession(state,target).some(s=>s.id===p.studentId))continue;
            const extra=addSupplementaryStudent(state,target.id,p.studentId,p.rate,plan.title);extra.planId=plan.id;
          }
        }
      }
    }
  }
  state.sessions.sort((a,b)=>a.date.localeCompare(b.date)||a.start.localeCompare(b.start));
  return added;
}
export function stopSupplementaryPlan(state, planId, stopDate=todayVN()) {
  const plan=(state.supplementaryPlans || []).find(p=>p.id===planId);
  if(!plan || !isDate(stopDate))fail('Lịch hoặc ngày ngừng phụ đạo không hợp lệ.');
  const previous=new Date(stopDate+'T12:00:00Z');previous.setUTCDate(previous.getUTCDate()-1);
  const end=previous.toISOString().slice(0,10);
  if(end<plan.startDate)plan.active=false;
  else plan.endDate=plan.endDate&&plan.endDate<end?plan.endDate:end;
  const result={cancelled:0,removed:0,preserved:0};
  for(const s of state.sessions) {
    if(s.originalDate<stopDate)continue;
    if(s.planId===planId) {
      if(s.status==='scheduled'&&s.date===s.originalDate&&!Object.values(s.attendance).some(a=>a.status==='present')){s.status='cancelled';result.cancelled++;}
      else if(s.status!=='cancelled')result.preserved++;
    }
    for(const extra of [...(s.extras || [])].filter(e=>e.planId===planId)) {
      const a=s.attendance[extra.studentId];
      if(s.status==='scheduled'&&s.date===s.originalDate&&a?.status==='pending'&&a.rate==null&&!a.submitted&&!a.reviewed&&!a.note){removeSupplementaryStudent(state,s.id,extra.studentId);result.removed++;}
      else result.preserved++;
    }
  }
  return result;
}

/** Save class dates and remove only empty, unreferenced slots outside the class period. */
export function saveClass(state,classId,values,effectiveDate=todayVN()){
  if(values?.slots?.length)values={...values,days:values.slots.map(x=>x.day),start:values.slots[0].start,end:values.slots[0].end};
  if(!values||!isDate(values.startDate)||(values.endDate&&(!isDate(values.endDate)||values.endDate<values.startDate)))fail('Ngày bắt đầu hoặc kết thúc lớp không hợp lệ.');
  if(typeof values.name!=='string'||!values.name.trim()||!Array.isArray(values.days)||!values.days.length||new Set(values.days).size!==values.days.length||values.days.some(d=>!Number.isInteger(d)||d<1||d>7)||!TIME.test(values.start)||!TIME.test(values.end)||values.start>=values.end||!isMoney(values.rate))fail('Tên lớp, thứ học, giờ học hoặc học phí không hợp lệ.');
  validateSlots(values);
  const old=classId?state.classes.find(c=>c.id===classId):null;
  if(classId&&!old)fail('Không tìm thấy lớp học.');
  const original=old?{...old}:null;
  const record={...(old||{}),...values,id:classId||uid('lop'),name:values.name.trim(),endDate:values.endDate||null};
  if(old)Object.assign(old,record);else state.classes.push(record);
  const referenced=new Set(state.invoices.flatMap(i=>i.lines.filter(l=>l.sessionId!=null).map(l=>l.sessionId)));
  for(const s of state.sessions)for(const m of s.makeups||[])referenced.add(m.sourceSessionId);
  let removed=0,retained=0,updated=0;
  state.sessions=state.sessions.filter(s=>{
    if(s.classId!==record.id||sessionIsSupplementary(s))return true;
    const oldSlot=original&&classSlot(original,s.originalDate),newSlot=classSlot(record,s.originalDate);
    const outsidePeriod=s.originalDate<record.startDate||(record.endDate&&s.originalDate>record.endDate);
    const untouched=s.status==='scheduled'&&s.date===s.originalDate&&(!original||(s.start===oldSlot?.start&&s.end===oldSlot?.end))&&!s.topic&&!s.homework&&!s.homeworkAssigned&&!(s.makeups||[]).length&&!(s.extras||[]).length&&!(s.skippedPlanParticipants||[]).length&&!referenced.has(s.id)&&Object.values(s.attendance).every(untouchedAttendance);
    if(outsidePeriod){if(untouched){removed++;return false;}retained++;return true;}
    if(original&&s.date>=effectiveDate&&untouched){
      if(!newSlot){removed++;return false;}
      if(s.start!==newSlot.start||s.end!==newSlot.end){s.start=newSlot.start;s.end=newSlot.end;updated++;}
    }
    return true;
  });
  return {class:record,removed,retained,updated};
}
/** Delete unused records, otherwise archive without changing attendance or invoices. */
const entityList = (state,kind) => kind==='class'?state.classes:kind==='student'?state.students:kind==='plan'?(state.supplementaryPlans||[]):fail('Loại dữ liệu không hợp lệ.');
export function deletionInfo(state,kind,id) {
  const record=entityList(state,kind).find(x=>x.id===id);
  if(!record)fail('Không tìm thấy dữ liệu.');
  let references=0;
  if(kind==='class')references=state.students.filter(x=>x.classId===id).length+state.sessions.filter(x=>x.classId===id).length+(state.supplementaryPlans||[]).filter(x=>x.classId===id).length;
  if(kind==='student')references=state.invoices.filter(x=>x.studentId===id).length+(state.supplementaryPlans||[]).filter(p=>p.participants.some(x=>x.studentId===id)).length+state.sessions.filter(s=>Object.hasOwn(s.attendance,id)||(s.extras||[]).some(x=>x.studentId===id)||(s.makeups||[]).some(x=>x.studentId===id)||(s.skippedPlanParticipants||[]).some(x=>x.studentId===id)).length;
  if(kind==='plan')references=state.sessions.filter(s=>s.planId===id||(s.extras||[]).some(x=>x.planId===id)||(s.skippedPlanParticipants||[]).some(x=>x.planId===id)).length;
  return {record,references,mode:references?'archive':'delete'};
}
function untouchedSession(state,s) {
  return s.status==='scheduled'&&s.date===s.originalDate&&!s.topic&&!s.homework&&!s.homeworkAssigned&&Object.values(s.attendance).every(untouchedAttendance)&&!state.invoices.some(i=>i.lines.some(l=>l.sessionId===s.id))&&!state.sessions.some(x=>(x.makeups||[]).some(m=>m.sourceSessionId===s.id));
}
export function deleteEntity(state,kind,id,effectiveDate=todayVN()) {
  if(!isDate(effectiveDate))fail('Ngày lưu trữ không hợp lệ.');
  const info=deletionInfo(state,kind,id),record=info.record;
  if(info.mode==='delete'){const list=entityList(state,kind);list.splice(list.indexOf(record),1);return {mode:'delete'};}
  if(record.archivedAt)return {mode:'archive'};
  record.archiveMeta={active:record.active??null,endedAt:record.endedAt??null};
  record.archivedAt=new Date().toISOString();record.archivedOn=effectiveDate;record.active=false;
  if(kind==='student'&&(!record.joinedAt||record.joinedAt<=effectiveDate))record.endedAt=record.endedAt&&record.endedAt<effectiveDate?record.endedAt:effectiveDate;
  let cancelled=0;
  for(const s of state.sessions){
    if(s.date<=effectiveDate||!untouchedSession(state,s))continue;
    const expected=classSlot(kind==='plan'?record:(s.planId?(state.supplementaryPlans||[]).find(p=>p.id===s.planId):state.classes.find(c=>c.id===s.classId)),s.originalDate);
    const unchangedTime=!expected||(s.start===expected.start&&s.end===expected.end);
    const matches=unchangedTime&&(kind==='class'?s.classId===id&&!sessionIsSupplementary(s)&&!(s.extras||[]).length&&!(s.makeups||[]).length:kind==='plan'?s.planId===id:sessionIsSupplementary(s)&&(s.extras||[]).some(x=>x.studentId===id)&&rosterForSession(state,s).length===0);
    if(matches){s.status='cancelled';s.archivedCancelBy=kind+':'+id;cancelled++;}
  }
  return {mode:'archive',cancelled};
}
export function restoreEntity(state,kind,id,effectiveDate=todayVN()) {
  if(!isDate(effectiveDate))fail('Ngày khôi phục không hợp lệ.');
  const record=entityList(state,kind).find(x=>x.id===id);
  if(!record?.archivedAt)fail('Dữ liệu này chưa được lưu trữ.');
  const meta=record.archiveMeta||{};
  if(meta.active==null)delete record.active;else record.active=meta.active;
  if(meta.endedAt==null)delete record.endedAt;else record.endedAt=meta.endedAt;
  delete record.archivedAt;delete record.archivedOn;delete record.archiveMeta;
  for(const s of state.sessions)if(s.archivedCancelBy){
    const [ownerKind,...ownerParts]=s.archivedCancelBy.split(':'),owner=entityList(state,ownerKind).find(x=>x.id===ownerParts.join(':'));
    if(owner?.archivedAt||(!sessionIsSupplementary(s)&&state.classes.find(c=>c.id===s.classId)?.archivedAt)||(s.planId&&(state.supplementaryPlans||[]).find(p=>p.id===s.planId)?.archivedAt)||(sessionIsSupplementary(s)&&!rosterForSession(state,s).length))continue;
    if(s.status==='cancelled'&&s.date>effectiveDate)s.status='scheduled';delete s.archivedCancelBy;
  }
  return record;
}
export function studentMonthSessions(state,studentId,month){
  if(!getStudent(state,studentId)||!MONTH.test(month)||!isDate(month+'-01'))fail('Học sinh hoặc tháng không hợp lệ.');
  return state.sessions.filter(s=>s.date.startsWith(month)&&rosterForSession(state,s).some(st=>st.id===studentId)).map(s=>{
    const a=s.attendance[studentId]||pendingAttendance(),extra=(s.extras||[]).find(x=>x.studentId===studentId),makeup=(s.makeups||[]).find(x=>x.studentId===studentId),rate=a.rate??extra?.rate??effectiveRate(state,studentId);
    return {sessionId:s.id,date:s.date,start:s.start,end:s.end,title:extra?.title||sessionLabel(state,s),kind:makeup?'makeup':sessionIsSupplementary(s)||extra?'supplementary':'regular',recurring:Boolean(s.planId||extra?.planId),status:s.status==='cancelled'?'cancelled':a.status,rate,amount:s.status!=='cancelled'&&a.status==='present'?rate:0,topic:s.topic||'',homeworkAssigned:Boolean(s.homeworkAssigned),homework:s.homework||'',submitted:Boolean(a.submitted),reviewed:Boolean(a.reviewed)};
  }).sort((a,b)=>(a.date+a.start).localeCompare(b.date+b.start)||a.sessionId.localeCompare(b.sessionId));
}

export function computeInvoice(state, studentId, month) {
  if (!getStudent(state, studentId) || !MONTH.test(month) || !isDate(month + '-01')) fail('Học sinh hoặc tháng không hợp lệ.');
  const lines = [];
  for (const session of state.sessions) {
    const attendance = session.attendance?.[studentId];
    if (monthOf(session.date) !== month || session.status === 'cancelled' || attendance?.status !== 'present') continue;
    const makeup = (session.makeups || []).find(m => m.studentId === studentId);
    const extra = (session.extras || []).find(entry => entry.studentId === studentId);
    const amount = isMoney(attendance.rate) ? attendance.rate : extra?.rate ?? effectiveRate(state, studentId, makeup?.sourceSessionId);
    lines.push({ sessionId: session.id, date: session.date, label: `${extra?.title ? extra.title+' · '+sessionLabel(state,session) : sessionLabel(state, session)}${makeup ? ' · Học bù' : extra && !sessionIsSupplementary(session) ? ' · Học bổ trợ' : ''}`, amount });
  }
  lines.sort((a, b) => a.date.localeCompare(b.date) || a.sessionId.localeCompare(b.sessionId));
  return { studentId, month, lines, total: lines.reduce((sum, line) => sum + line.amount, 0) };
}
export function createInvoice(state, studentId, month) {
  const existing = state.invoices.find(i => i.studentId === studentId && i.month === month);
  if (existing && (existing.tuitionLocked || existing.notifiedAt || (existing.payments || []).length)) return existing;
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
  Object.assign(invoice, computed, { notifiedAt: null, tuitionLocked: false, revisedAt: new Date().toISOString() });
  return invoice;
}
/** Add a named, positive monthly fee without changing an existing tuition snapshot. */
export function addInvoiceCharge(state, studentId, month, options) {
  if (!getStudent(state, studentId) || !MONTH.test(month) || !isDate(month + '-01')) fail('Học sinh hoặc tháng không hợp lệ.');
  const label = typeof options?.label === 'string' ? options.label.trim() : '';
  if (!label || label.length > 1000) fail('Nhập tên khoản thu thêm (tối đa 1000 ký tự).');
  if (!isMoney(options.amount) || options.amount === 0) fail('Khoản thu thêm phải là số tiền nguyên lớn hơn 0.');
  const date = options.date || null;
  if (date != null && (!isDate(date) || monthOf(date) !== month)) fail('Ngày khoản thu phải thuộc tháng học phí.');
  const existing = state.invoices.find(invoice => invoice.studentId === studentId && invoice.month === month);
  const baseTotal = existing ? existing.total : computeInvoice(state, studentId, month).total;
  if (!isMoney(baseTotal + options.amount)) fail('Tổng học phí vượt giới hạn cho phép.');
  const invoice = existing || createInvoice(state, studentId, month);
  if (invoice.notifiedAt || invoice.payments.length) invoice.tuitionLocked = true;
  invoice.lines.push({ id: uid('charge'), sessionId: null, kind: 'charge', date, label, amount: options.amount });
  invoice.total += options.amount;
  invoice.notifiedAt = null;
  return invoice;
}
export function removeInvoiceCharge(state, invoiceId, lineId) {
  const invoice = state.invoices.find(entry => entry.id === invoiceId);
  const line = invoice?.lines.find(entry => entry.id === lineId && entry.kind === 'charge' && entry.sessionId == null);
  if (!invoice || !line) fail('Không tìm thấy khoản thu thêm.');
  const received = invoice.payments.reduce((sum, payment) => sum + payment.amount, 0);
  const total = invoice.total - line.amount;
  if (!isMoney(total) || total < received) fail('Không thể xóa khoản thu vì tổng còn lại thấp hơn số tiền đã nhận.');
  if (invoice.notifiedAt || invoice.payments.length) invoice.tuitionLocked = true;
  invoice.lines = invoice.lines.filter(entry => entry !== line);
  invoice.total = total;
  invoice.notifiedAt = null;
  return invoice;
}
export function invoiceTotals(invoice) {
  const result = { tuition: 0, charges: 0, adjustments: 0, total: invoice.total };
  for (const line of invoice.lines || []) {
    if (line.sessionId != null) result.tuition += line.amount;
    else if (line.kind === 'charge') result.charges += line.amount;
    else result.adjustments += line.amount;
  }
  return result;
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
  if (state.settings.trackStudentHomework != null && typeof state.settings.trackStudentHomework !== 'boolean') fail('Thiết lập theo dõi bài tập không hợp lệ.');
  for(const item of [...state.classes,...state.students,...(Array.isArray(state.supplementaryPlans)?state.supplementaryPlans:[])]){
    if(item.archivedAt!=null&&(typeof item.archivedAt!=='string'||Number.isNaN(Date.parse(item.archivedAt))||!isDate(item.archivedOn)||item.active!==false))fail('Thông tin lưu trữ không hợp lệ.');
    if(item.archiveMeta!=null&&(!item.archiveMeta||typeof item.archiveMeta!=='object'||(item.archiveMeta.active!=null&&typeof item.archiveMeta.active!=='boolean')||(item.archiveMeta.endedAt!=null&&!isDate(item.archiveMeta.endedAt))))fail('Thông tin khôi phục không hợp lệ.');
  }
  const classIds = new Set(state.classes.map(c => c.id));
  const studentIds = new Set(state.students.map(s => s.id));
  const sessionIds = new Set(state.sessions.map(s => s.id));
  for (const cls of state.classes) {
    if (typeof cls.name !== 'string' || !cls.name.trim() || cls.name.length > 200) fail('Tên lớp không hợp lệ.');
    if (!Array.isArray(cls.days) || !cls.days.length || new Set(cls.days).size !== cls.days.length || cls.days.some(d => !Number.isInteger(d) || d < 1 || d > 7)) fail('Ngày học trong tuần không hợp lệ.');
    if (!TIME.test(cls.start) || !TIME.test(cls.end) || cls.start >= cls.end) fail('Giờ kết thúc lớp phải sau giờ bắt đầu.');
    validateSlots(cls);
    if (!isMoney(cls.rate)) fail('Đơn giá lớp phải là số tiền không âm.');
    for (const key of ['startDate', 'endDate']) if (cls[key] && !isDate(cls[key])) fail('Ngày mở hoặc kết thúc lớp không hợp lệ.');
    if(cls.startDate&&cls.endDate&&cls.endDate<cls.startDate)fail('Ngày kết thúc lớp phải sau ngày bắt đầu.');
  }
  for (const student of state.students) {
    if (!classIds.has(student.classId)) fail('Lớp của học sinh không tồn tại.');
    if (typeof student.name !== 'string' || !student.name.trim() || student.name.length > 200) fail('Tên học sinh không hợp lệ.');
    if (student.rate != null && !isMoney(student.rate)) fail('Đơn giá học sinh phải là số tiền không âm.');
    if (student.joinedAt && !isDate(student.joinedAt)) fail('Ngày bắt đầu học không hợp lệ.');
    if (student.endedAt && (!isDate(student.endedAt) || student.endedAt < student.joinedAt)) fail('Ngày nghỉ học không hợp lệ.');
  }
  if (state.supplementaryPlans != null && (!Array.isArray(state.supplementaryPlans) || state.supplementaryPlans.length > 20000)) fail('Danh sách lịch phụ đạo cố định không hợp lệ.');
  const planIds = new Set();
  for (const plan of state.supplementaryPlans || []) {
    validSupplementaryPlan(state, plan);
    if (planIds.has(plan.id)) fail('Mã lịch phụ đạo cố định bị trùng.');
    planIds.add(plan.id);
  }
  const planDates = new Set();
  const originalKeys = new Set(), makeupKeys = new Set();
  for (const session of state.sessions) {
    if (!classIds.has(session.classId) || !isDate(session.date) || !isDate(session.originalDate)) fail('Lớp hoặc ngày của buổi học không hợp lệ.');
    if (!TIME.test(session.start) || !TIME.test(session.end) || session.start >= session.end) fail('Giờ của buổi học không hợp lệ.');
    if(session.archivedCancelBy!=null){
      if(typeof session.archivedCancelBy!=='string')fail('Liên kết buổi lưu trữ không hợp lệ.');
      const [kind,...parts]=session.archivedCancelBy.split(':'),id=parts.join(':');
      if(!['class','student','plan'].includes(kind)||!entityList(state,kind).some(x=>x.id===id))fail('Liên kết buổi lưu trữ không tồn tại.');
    }
    if (!SESSION_STATUS.includes(session.status)) fail('Trạng thái buổi học không hợp lệ.');
    if (session.kind != null && !['regular', 'supplementary'].includes(session.kind)) fail('Loại buổi học không hợp lệ.');
    if (session.title != null && (typeof session.title !== 'string' || session.title.length > 200)) fail('Tên buổi học không hợp lệ.');
    if (session.planId != null) {
      const plan = (state.supplementaryPlans || []).find(p=>p.id===session.planId);
      const key = session.planId+'|'+session.originalDate;
      if (!plan || plan.mode!=='private' || !sessionIsSupplementary(session) || plan.classId!==session.classId || planDates.has(key)) fail('Liên kết buổi phụ đạo cố định không hợp lệ hoặc bị trùng.');
      planDates.add(key);
    }
    if (!sessionIsSupplementary(session)) {
      const originalKey = session.classId + '|' + session.originalDate;
      if (originalKeys.has(originalKey)) fail('Buổi học bị trùng ngày gốc.');
      originalKeys.add(originalKey);
    }
    if(session.skippedPlanParticipants!=null&&!Array.isArray(session.skippedPlanParticipants))fail('Ngoại lệ phụ đạo cố định không hợp lệ.');
    const skippedKeys=new Set();
    for(const x of session.skippedPlanParticipants || []){
      const plan=(state.supplementaryPlans || []).find(p=>p.id===x?.planId),key=x?.planId+'|'+x?.studentId;
      if(!plan||plan.mode!=='join'||plan.classId!==session.classId||!plan.participants.some(p=>p.studentId===x.studentId)||skippedKeys.has(key))fail('Ngoại lệ phụ đạo cố định không hợp lệ hoặc bị trùng.');
      skippedKeys.add(key);
    }
    if ((session.extras != null && !Array.isArray(session.extras)) || (sessionIsSupplementary(session) && !Array.isArray(session.extras))) fail('Danh sách học sinh bổ trợ không hợp lệ.');
    const extraIds = new Set();
    for (const extra of session.extras || []) {
      if (!extra || !studentIds.has(extra.studentId) || extraIds.has(extra.studentId) || !isMoney(extra.rate)) fail('Học sinh hoặc đơn giá buổi bổ trợ không hợp lệ hay bị trùng.');
      if (!sessionIsSupplementary(session) && getStudent(state, extra.studentId).classId === session.classId) fail('Học sinh bổ trợ đã thuộc lớp của buổi học thường.');
      if (extra.planId != null) {
        const plan=(state.supplementaryPlans || []).find(p=>p.id===extra.planId);
        if(!plan || plan.mode!=='join' || sessionIsSupplementary(session) || plan.classId!==session.classId || !plan.participants.some(p=>p.studentId===extra.studentId)) fail('Liên kết học ghép cố định không hợp lệ.');
      }
      if(extra.title!=null&&(typeof extra.title!=='string'||extra.title.length>200))fail('Tên lịch phụ đạo học ghép không hợp lệ.');
      extraIds.add(extra.studentId);
    }
    if (!session.attendance || typeof session.attendance !== 'object' || Array.isArray(session.attendance)) fail('Bảng điểm danh không hợp lệ.');
    for (const [studentId, attendance] of Object.entries(session.attendance)) {
      if (!studentIds.has(studentId) || !attendance || !ATTENDANCE.includes(attendance.status)) fail('Điểm danh chứa học sinh hoặc trạng thái không hợp lệ.');
      if (sessionIsSupplementary(session) && !extraIds.has(studentId)) fail('Điểm danh buổi bổ trợ phải thuộc danh sách học sinh đã chọn.');
      if (attendance.rate != null && !isMoney(attendance.rate)) fail('Đơn giá điểm danh không hợp lệ.');
      if (attendance.status === 'present' && !isMoney(attendance.rate)) fail('Buổi có mặt phải lưu đơn giá tại thời điểm điểm danh.');
      if (attendance.submitted != null && typeof attendance.submitted !== 'boolean') fail('Trạng thái nộp bài không hợp lệ.');
      if (attendance.reviewed != null && typeof attendance.reviewed !== 'boolean') fail('Trạng thái nhận xét không hợp lệ.');
    }
    for (const studentId of extraIds) if (!session.attendance[studentId]) fail('Thiếu điểm danh của học sinh bổ trợ.');
    if (!Array.isArray(session.makeups)) fail('Danh sách học bù không hợp lệ.');
    if (sessionIsSupplementary(session) && session.makeups.length) fail('Buổi bổ trợ có danh sách riêng, không chứa liên kết học bù.');
    const rosterKeys = new Set();
    for (const makeup of session.makeups) {
      if (!makeup || !studentIds.has(makeup.studentId) || !sessionIds.has(makeup.sourceSessionId) || makeup.sourceSessionId === session.id) fail('Liên kết học bù không hợp lệ.');
      const source = getSession(state, makeup.sourceSessionId);
      if (sessionIsSupplementary(source) || (source.extras || []).some(extra => extra.studentId === makeup.studentId) || extraIds.has(makeup.studentId)) fail('Buổi bổ trợ và học bù phải có liên kết riêng biệt.');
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
    if (invoice.tuitionLocked != null && typeof invoice.tuitionLocked !== 'boolean') fail('Trạng thái khóa học phí không hợp lệ.');
    const lineKeys = new Set(), lineIds = new Set();
    for (const line of invoice.lines) {
      if (!line || typeof line.label !== 'string' || !line.label.trim() || line.label.length > 1000) fail('Nội dung học phí không hợp lệ.');
      if (line.id != null) {
        if (typeof line.id !== 'string' || !line.id || line.id.length > 150 || lineIds.has(line.id)) fail('Mã khoản thu bị trùng hoặc không hợp lệ.');
        lineIds.add(line.id);
      }
      if (line.sessionId == null) {
        if (line.kind === 'charge') {
          if (!line.id || !isMoney(line.amount) || line.amount === 0 || (line.date != null && (!isDate(line.date) || monthOf(line.date) !== invoice.month))) fail('Khoản thu thêm phải có mã, số tiền dương và ngày thuộc tháng học phí.');
        } else if ((line.kind != null && line.kind !== 'adjustment') || !Number.isSafeInteger(line.amount) || line.amount === 0 || line.date != null) fail('Khoản điều chỉnh học phí không hợp lệ.');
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
  state.settings = { ...state.settings, teacherName: 'Hofuda · Minh họa', demo: true };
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
  moved.date = '2026-11-24'; moved.start = '19:45'; moved.end = '21:15'; moved.rescheduleNote = 'Giáo viên có việc gia đình, học bù sang tối thứ Ba.';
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
