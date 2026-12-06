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
  const hour = parts.hour === '24' ? '00' : parts.hour;
  const minuteBucket = Number(parts.minute) < 30 ? '00' : '30';
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    timeSlot: `${hour}:${minuteBucket}`,
  };
}

export async function inspectTodayPending(DB, bookId, todayDate) {
  const book = await DB.prepare('SELECT ready FROM classroom_books WHERE id = ?').bind(bookId).first();
  if (book?.ready === 1) {
    const rows = (await DB.prepare(
      "SELECT id, status FROM lesson_sessions WHERE book_id = ? AND date = ? AND status != 'cancelled'"
    ).bind(bookId, todayDate).all())?.results || [];
    const totalToday = rows.length;
    const pendingToday = rows.filter(r => r.status !== 'completed').length;
    return { totalToday, pendingToday };
  }
  const legacy = await DB.prepare('SELECT data FROM app_state WHERE id = ?').bind(bookId).first();
  if (!legacy?.data) return { totalToday: 0, pendingToday: 0 };
  try {
    const state = JSON.parse(legacy.data);
    const sessions = (state.sessions || []).filter(s => s.date === todayDate && s.status !== 'cancelled');
    return {
      totalToday: sessions.length,
      pendingToday: sessions.filter(s => s.status !== 'completed').length,
    };
  } catch {
    return { totalToday: 0, pendingToday: 0 };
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

export async function runDailyReminders(env, { now = () => Date.now(), fetchImpl = fetch } = {}) {
  const DB = env?.DB;
  if (!DB || !env?.VAPID_PUBLIC_KEY || !env?.VAPID_PRIVATE_JWK || !env?.VAPID_SUBJECT) {
    return { skipped: true, reason: 'missing_config', sent: 0, removed: 0 };
  }
  const { date: todayDate, timeSlot } = vietnamNowParts(now());
  const subs = (await DB.prepare(
    'SELECT * FROM push_subscriptions WHERE enabled = 1 AND remind_time = ? AND (last_sent_date IS NULL OR last_sent_date < ?)'
  ).bind(timeSlot, todayDate).all())?.results || [];
  if (!subs.length) return { date: todayDate, timeSlot, checked: 0, sent: 0, skippedPending: 0, removed: 0 };

  const bookStatsCache = new Map();
  const vapid = {
    publicKey: env.VAPID_PUBLIC_KEY,
    privateJwk: env.VAPID_PRIVATE_JWK,
    subject: env.VAPID_SUBJECT,
  };
  let sent = 0, skippedPending = 0, removed = 0, failed = 0;

  for (const sub of subs) {
    let stats = bookStatsCache.get(sub.book_id);
    if (!stats) {
      stats = await inspectTodayPending(DB, sub.book_id, todayDate);
      bookStatsCache.set(sub.book_id, stats);
    }
    if (sub.only_when_pending && stats.pendingToday === 0) {
      skippedPending++;
      continue;
    }
    const payload = buildReminderPayload({ ...stats, remindTime: sub.remind_time });
    try {
      const result = await sendWebPush(sub, payload, vapid, { fetchImpl, now });
      if (result.ok) {
        sent++;
        await DB.prepare('UPDATE push_subscriptions SET last_sent_date = ?, updated_at = ? WHERE id = ?')
          .bind(todayDate, new Date(now()).toISOString(), sub.id).run();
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
  return { date: todayDate, timeSlot, checked: subs.length, sent, skippedPending, removed, failed };
}

export default {
  fetch() {
    return new Response('Not found', { status: 404 });
  },
  async scheduled(controller, env, ctx) {
    ctx.waitUntil(runDailyReminders(env, { now: () => controller?.scheduledTime || Date.now() }));
  },
};
