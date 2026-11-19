export function quotaNotice(resetAt){
 const reset=new Date(resetAt*1000),day=new Intl.DateTimeFormat('vi-VN',{timeZone:'Asia/Ho_Chi_Minh',day:'2-digit',month:'2-digit'}).format(reset);
 return{code:'d1_write_limit',readOnly:true,writeBlockedUntil:resetAt,error:'Đã chạm hạn mức ghi miễn phí hôm nay. Bạn vẫn xem và tải bản sao lưu được; lưu thay đổi mở lại lúc 07:00 ngày '+day+' (giờ Việt Nam).'};
}
export function configuredQuota(env,time=Math.floor(Date.now()/1000)){const resetAt=Number(env?.D1_WRITE_BLOCKED_UNTIL);return resetAt>time?quotaNotice(resetAt):null;}
export function databaseQuota(error,time=Math.floor(Date.now()/1000)){
 if(/exceeded D1.*(?:daily row write limit|daily.*write)/i.test(error?.message||''))return quotaNotice((Math.floor(time/86400)+1)*86400);
 return null;
}
