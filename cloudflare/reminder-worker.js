import { sendWebPush } from './webpush.js';

const TIME_ZONE = 'Asia/Ho_Chi_Minh';

export function vietnamNowParts(nowMs = Date.now()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: TIME_ZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(new Date(nowMs)).map(p => [p.type, p.value])
  );
  const hourStr = parts.hour === '24' ? '00' : parts.hour;
  const hour = Number(hourStr);
  const minute = Number(parts.minute);
  const minuteBucket = minute < 30 ? '00' : '30';
  const slot15 = Math.floor(minute / 15) * 15;
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    month: `${parts.year}-${parts.month}`,
    dayOfMonth: Number(parts.day),
    hour,
    minute,
    slot15,
    totalMinutes: hour * 60 + minute,
    timeSlot: `${hourStr}:${minuteBucket}`,
  };
}

function previousMonth(ym) {
  const [y, m] = ym.split('-').map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
}

function parseHm(hm) {
  if (typeof hm !== 'string') return null;
  const m = /^(\d{2}):(\d{2})$/.exec(hm);
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

function formatVnd(amount) {
  return new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND', maximumFractionDigits: 0 }).format(amount || 0);
}

export async function inspectTodaySchedule(DB, bookId, todayDate) {
  const book = await DB.prepare('SELECT ready FROM classroom_books WHERE id = ?').bind(bookId).first();
  if (book?.ready === 1) {
    const classRows = (await DB.prepare('SELECT id, data FROM classes WHERE book_id = ?').bind(bookId).all())?.results || [];
    const classMap = new Map();
    for (const r of classRows) {
      try { classMap.set(r.id, JSON.parse(r.data)); } catch {}
    }
    const rows = (await DB.prepare(
      "SELECT id, data, status FROM lesson_sessions WHERE book_id = ? AND date = ? AND status != 'cancelled'"
    ).bind(bookId, todayDate).all())?.results || [];
    const sessions = rows.map(r => {
      let d = {};
      try { d = JSON.parse(r.data); } catch {}
      const title = d.title || classMap.get(d.classId)?.name || 'Buổi học';
      return { id: r.id, status: r.status || d.status || 'scheduled', start: d.start || '', end: d.end || '', title };
    });
    return {
      totalToday: sessions.length,
      pendingToday: sessions.filter(s => s.status !== 'completed').length,
      sessions,
    };
  }
  const legacy = await DB.prepare('SELECT data FROM app_state WHERE id = ?').bind(bookId).first();
  if (!legacy?.data) return { totalToday: 0, pendingToday: 0, sessions: [] };
  try {
    const state = JSON.parse(legacy.data);
    const classMap = new Map((state.classes || []).map(c => [c.id, c]));
    const sessions = (state.sessions || [])
      .filter(s => s.date === todayDate && s.status !== 'cancelled')
      .map(s => ({
        id: s.id,
        status: s.status || 'scheduled',
        start: s.start || '',
        end: s.end || '',
        title: s.title || classMap.get(s.classId)?.name || 'Buổi học',
      }));
    return {
      totalToday: sessions.length,
      pendingToday: sessions.filter(s => s.status !== 'completed').length,
      sessions,
    };
  } catch {
    return { totalToday: 0, pendingToday: 0, sessions: [] };
  }
}

export async function inspectTodayPending(DB, bookId, todayDate) {
  const { totalToday, pendingToday } = await inspectTodaySchedule(DB, bookId, todayDate);
  return { totalToday, pendingToday };
}

export async function inspectMonthTuition(DB, bookId, targetMonth) {
  const summarize = (invoices, sessions) => {
    const monthInvoices = invoices.filter(i => i.month === targetMonth);
    const billedIds = new Set(monthInvoices.map(i => i.studentId));
    let unpaidCount = 0;
    let totalDue = 0;
    let unnotifiedCount = 0;
    for (const inv of monthInvoices) {
      const paid = (inv.payments || []).reduce((sum, p) => sum + (Number(p.amount) || 0), 0);
      const due = Math.max(0, (Number(inv.total) || 0) - paid);
      if (due > 0) {
        unpaidCount++;
        totalDue += due;
        if (!inv.notifiedAt) unnotifiedCount++;
      }
    }
    const presentUnbilled = new Set();
    for (const s of sessions) {
      if (!s.date?.startsWith(targetMonth) || s.status === 'cancelled') continue;
      for (const [sid, att] of Object.entries(s.attendance || {})) {
        if (att?.status === 'present' && !billedIds.has(sid)) presentUnbilled.add(sid);
      }
    }
    return { unpaidCount, totalDue, unnotifiedCount, unbilledCount: presentUnbilled.size };
  };

  const book = await DB.prepare('SELECT ready FROM classroom_books WHERE id = ?').bind(bookId).first();
  if (book?.ready === 1) {
    const invRows = (await DB.prepare('SELECT data FROM invoices WHERE book_id = ?').bind(bookId).all())?.results || [];
    const sesRows = (await DB.prepare("SELECT data FROM lesson_sessions WHERE book_id = ? AND date LIKE ? AND status != 'cancelled'").bind(bookId, targetMonth + '-%').all())?.results || [];
    const invoices = invRows.map(r => { try { return JSON.parse(r.data); } catch { return null; } }).filter(Boolean);
    const sessions = sesRows.map(r => { try { return JSON.parse(r.data); } catch { return null; } }).filter(Boolean);
    return summarize(invoices, sessions);
  }
  const legacy = await DB.prepare('SELECT data FROM app_state WHERE id = ?').bind(bookId).first();
  if (!legacy?.data) return { unpaidCount: 0, totalDue: 0, unnotifiedCount: 0, unbilledCount: 0 };
  try {
    const state = JSON.parse(legacy.data);
    return summarize(state.invoices || [], state.sessions || []);
  } catch {
    return { unpaidCount: 0, totalDue: 0, unnotifiedCount: 0, unbilledCount: 0 };
  }
}

export function buildReminderPayload({ pendingToday, totalToday, remindTime }) {
  if (pendingToday > 0) {
    return {
      title: 'Hofuda · Nhắc ghi chép cuối ngày',
      body: `Hôm nay còn ${pendingToday} buổi dạy chưa hoàn tất điểm danh và ghi chú. Chạm để cập nhật ngay.`,
      url: '/#calendar',
      tag: 'hofuda-daily-reminder',
    };
  }
  if (totalToday > 0) {
    return {
      title: 'Hofuda · Tổng kết ngày dạy',
      body: `Bạn đã hoàn tất ${totalToday} buổi dạy hôm nay. Kiểm tra nhanh lịch ngày mai và sổ học phí nhé.`,
      url: '/#overview',
      tag: 'hofuda-daily-reminder',
    };
  }
  return {
    title: 'Hofuda · Nhắc cập nhật sổ lớp',
    body: `Đã đến ${remindTime} — mở Hofuda để xem nhanh lịch dạy ngày mai và các khoản học phí cần theo dõi.`,
    url: '/#overview',
    tag: 'hofuda-daily-reminder',
  };
}

export function buildClassReminderPayload(session, minutesLeft) {
  const timeText = session.end ? `${session.start}–${session.end}` : session.start;
  return {
    title: 'Hofuda · Sắp đến giờ dạy',
    body: `${session.title} (${timeText}) bắt đầu sau khoảng ${minutesLeft} phút. Chạm để mở danh sách điểm danh.`,
    url: '/#calendar',
    tag: `hofuda-class-${session.id}`,
  };
}

export function buildTuitionReminderPayload(targetMonth, stats) {
  const monthLabel = `${Number(targetMonth.slice(5))}/${targetMonth.slice(0, 4)}`;
  const parts = [];
  if (stats.unpaidCount > 0) parts.push(`${stats.unpaidCount} học sinh chưa đóng đủ (${formatVnd(stats.totalDue)})`);
  if (stats.unbilledCount > 0) parts.push(`${stats.unbilledCount} học sinh chưa lập phiếu`);
  return {
    title: `Hofuda · Nhắc học phí tháng ${monthLabel}`,
    body: `Còn ${parts.join(' và ')}. Chạm để mở sổ học phí và gửi thông báo phụ huynh.`,
    url: '/#tuition',
    tag: `hofuda-tuition-${targetMonth}`,
  };
}

function parseSentClassIds(raw, todayDate) {
  if (typeof raw !== 'string' || !raw.startsWith(todayDate + '|')) return new Set();
  return new Set(raw.slice(todayDate.length + 1).split(',').filter(Boolean));
}

export async function runDailyReminders(env, { now = () => Date.now(), fetchImpl = fetch } = {}) {
  const DB = env?.DB;
  if (!DB || !env?.VAPID_PUBLIC_KEY || !env?.VAPID_PRIVATE_JWK || !env?.VAPID_SUBJECT) {
    return { skipped: true, reason: 'missing_config', sent: 0, removed: 0 };
  }
  const vn = vietnamNowParts(now());
  const { date: todayDate, month: currentMonth, dayOfMonth, hour, slot15, totalMinutes, timeSlot } = vn;
  const subs = (await DB.prepare('SELECT * FROM push_subscriptions WHERE enabled = ?').bind(1).all())?.results || [];
  if (!subs.length) {
    return { date: todayDate, timeSlot, checked: 0, sent: 0, classSent: 0, tuitionSent: 0, skippedPending: 0, removed: 0, failed: 0 };
  }

  const scheduleCache = new Map();
  const tuitionCache = new Map();
  const vapid = {
    publicKey: env.VAPID_PUBLIC_KEY,
    privateJwk: env.VAPID_PRIVATE_JWK,
    subject: env.VAPID_SUBJECT,
  };
  let sent = 0, classSent = 0, tuitionSent = 0, skippedPending = 0, removed = 0, failed = 0;
  const nowIso = new Date(now()).toISOString();

  async function getSchedule(bookId) {
    if (!scheduleCache.has(bookId)) scheduleCache.set(bookId, await inspectTodaySchedule(DB, bookId, todayDate));
    return scheduleCache.get(bookId);
  }

  async function getTuition(bookId, targetMonth) {
    const k = `${bookId}:${targetMonth}`;
    if (!tuitionCache.has(k)) tuitionCache.set(k, await inspectMonthTuition(DB, bookId, targetMonth));
    return tuitionCache.get(k);
  }

  for (const sub of subs) {
    let gone = false;

    // 1. Pre-class schedule reminder (checks upcoming scheduled sessions within lead window)
    if (sub.class_reminder !== 0) {
      const lead = Number(sub.class_lead_minutes) || 30;
      const schedule = await getSchedule(sub.book_id);
      const sentIds = parseSentClassIds(sub.last_class_sent_key, todayDate);
      const dueSessions = schedule.sessions.filter(s => {
        if (s.status !== 'scheduled' || sentIds.has(s.id)) return false;
        const startMin = parseHm(s.start);
        if (startMin === null) return false;
        const diff = startMin - totalMinutes;
        return diff > 0 && diff <= lead;
      });
      for (const s of dueSessions) {
        const diff = parseHm(s.start) - totalMinutes;
        try {
          const result = await sendWebPush(sub, buildClassReminderPayload(s, diff), vapid, { fetchImpl, now });
          if (result.ok) {
            classSent++;
            sent++;
            sentIds.add(s.id);
            const nextKey = `${todayDate}|${[...sentIds].slice(-30).join(',')}`;
            await DB.prepare('UPDATE push_subscriptions SET last_class_sent_key = ?, updated_at = ? WHERE id = ?')
              .bind(nextKey, nowIso, sub.id).run();
          } else if (result.gone) {
            gone = true;
            removed++;
            await DB.prepare('DELETE FROM push_subscriptions WHERE id = ?').bind(sub.id).run();
            break;
          } else {
            failed++;
          }
        } catch {
          failed++;
        }
      }
      if (gone) continue;
    }

    // 2. Daily evening wrap-up reminder (runs on :00 / :30 slots matching remind_time)
    const dailyEnabled = sub.daily_reminder !== 0;
    const isHalfHourTick = slot15 === 0 || slot15 === 30;
    if (dailyEnabled && isHalfHourTick && sub.remind_time === timeSlot && (!sub.last_sent_date || sub.last_sent_date < todayDate)) {
      const schedule = await getSchedule(sub.book_id);
      if (sub.only_when_pending && schedule.pendingToday === 0) {
        skippedPending++;
      } else {
        const payload = buildReminderPayload({ ...schedule, remindTime: sub.remind_time });
        try {
          const result = await sendWebPush(sub, payload, vapid, { fetchImpl, now });
          if (result.ok) {
            sent++;
            await DB.prepare('UPDATE push_subscriptions SET last_sent_date = ?, updated_at = ? WHERE id = ?')
              .bind(todayDate, nowIso, sub.id).run();
          } else if (result.gone) {
            gone = true;
            removed++;
            await DB.prepare('DELETE FROM push_subscriptions WHERE id = ?').bind(sub.id).run();
          } else {
            failed++;
          }
        } catch {
          failed++;
        }
      }
      if (gone) continue;
    }

    // 3. Monthly tuition reminder (runs at 09:00 VN on selected day of month)
    const tuitionDay = Number(sub.tuition_day) || 28;
    if (sub.tuition_reminder !== 0 && hour === 9 && slot15 === 0 && dayOfMonth === tuitionDay && (!sub.last_tuition_sent_month || sub.last_tuition_sent_month < currentMonth)) {
      const targetMonth = tuitionDay <= 10 ? previousMonth(currentMonth) : currentMonth;
      const tStats = await getTuition(sub.book_id, targetMonth);
      if (tStats.unpaidCount > 0 || tStats.unbilledCount > 0) {
        try {
          const result = await sendWebPush(sub, buildTuitionReminderPayload(targetMonth, tStats), vapid, { fetchImpl, now });
          if (result.ok) {
            tuitionSent++;
            sent++;
            await DB.prepare('UPDATE push_subscriptions SET last_tuition_sent_month = ?, updated_at = ? WHERE id = ?')
              .bind(currentMonth, nowIso, sub.id).run();
          } else if (result.gone) {
            removed++;
            await DB.prepare('DELETE FROM push_subscriptions WHERE id = ?').bind(sub.id).run();
          } else {
            failed++;
          }
        } catch {
          failed++;
        }
      }
    }
  }

  return { date: todayDate, timeSlot, checked: subs.length, sent, classSent, tuitionSent, skippedPending, removed, failed };
}

export default {
  fetch() {
    return new Response('Not found', { status: 404 });
  },
  async scheduled(controller, env, ctx) {
    ctx.waitUntil(runDailyReminders(env, { now: () => controller?.scheduledTime || Date.now() }));
  },
};
