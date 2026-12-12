import {createPersistenceClient} from './persistence.js';
import { emptyState, demoState, todayVN, monthOf, uid, generateSessions, pendingMonthlySchedule, rosterForSession, setAttendance, isSingleStudentAbsent, setSessionCompleted, addMakeup, computeInvoice, createInvoice, invoiceBalance, validateState, effectiveRate, invoiceChanged, reviseInvoice, removeMakeup, updateStudentEnrollment, createSupplementarySession, addSupplementaryStudent, removeSupplementaryStudent, sessionIsSupplementary, sessionLabel, addInvoiceCharge, removeInvoiceCharge, invoiceTotals, createSupplementaryPlan, stopSupplementaryPlan, saveClass, studentMonthSessions, classSlots, deletionInfo, deleteEntity, restoreEntity } from '/model.js';

const $ = (s, r=document) => r.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const searchFold = v => String(v ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd').toLocaleLowerCase('vi').trim();
const money = v => new Intl.NumberFormat('vi-VN',{style:'currency',currency:'VND',maximumFractionDigits:0}).format(v||0);
const dateText = (d, opts={day:'2-digit',month:'2-digit'}) => new Intl.DateTimeFormat('vi-VN',{timeZone:'Asia/Ho_Chi_Minh',...opts}).format(new Date(d+'T12:00:00+07:00'));
const today=todayVN();
const persistence=createPersistenceClient((...args)=>fetch(...args));
let state, persistedState=null, revision=0, changeSeq=0, savedSeq=0, flushPromise=null, authBusy=false, toastTimer=0, demo=false, demoAccount=false, accountEmail='', workspaceKey='', relational=false, writeBlockedUntil=0, writeNotice='', saving=false, failed=false, view=['overview','calendar','classes','students','tuition','settings'].includes(location.hash.slice(1))?location.hash.slice(1):'overview', month=monthOf(today), filter='', classFilter='', tuitionFilter='all', calendarMode='month', activeSession=null, lastFocus=null;
const trackHomework=()=>state?.settings?.trackStudentHomework===true;
let tutoringDraftMemory={},classesArchived=false,studentsArchived=false,calendarSelectedDate=today,deferredInstallPrompt=null,panelOpen=false,closingFromPop=false,activeDaySheet=null,activeModalSession=null;
const isMobileSheet=()=>Boolean(typeof window!=='undefined'&&typeof window.matchMedia==='function'&&window.matchMedia('(max-width: 760px)').matches);
function shiftDate(dateStr,delta){const d=new Date(dateStr+'T12:00:00+07:00');d.setDate(d.getDate()+delta);return new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Ho_Chi_Minh',year:'numeric',month:'2-digit',day:'2-digit'}).format(d);}
const isStandalone=()=>Boolean((typeof window!=='undefined'&&typeof window.matchMedia==='function'&&window.matchMedia('(display-mode: standalone)').matches)||(typeof navigator!=='undefined'&&navigator.standalone===true));
const isIOS=()=>typeof navigator!=='undefined'&&/iPad|iPhone|iPod/.test(navigator.userAgent||'');
const pushBrowserReady=()=>typeof window!=='undefined'&&typeof navigator!=='undefined'&&'serviceWorker'in navigator&&'PushManager'in window&&'Notification'in window;
let pushState={loaded:false,busy:false,supported:false,publicKey:'',enabled:false,deviceSubscribed:false,deviceCount:0,dailyReminder:true,remindTime:'21:30',onlyWhenPending:true,classReminder:true,classLeadMinutes:30,tuitionReminder:true,tuitionDay:28,endpoint:''};
const REMIND_TIMES=['19:00','19:30','20:00','20:30','21:00','21:30','22:00','22:30','23:00'];
const CLASS_LEADS=[[15,'Trước 15 phút'],[30,'Trước 30 phút'],[60,'Trước 60 phút']];
const TUITION_DAYS=[[25,'Ngày 25 hàng tháng (cuối tháng)'],[28,'Ngày 28 hàng tháng (cuối tháng)'],[1,'Ngày 1 hàng tháng (đầu tháng)'],[5,'Ngày 5 hàng tháng (đầu tháng)'],[10,'Ngày 10 hàng tháng']];
function b64uToBytes(str){const pad=str.length%4===0?'':'='.repeat(4-str.length%4);const bin=atob(str.replace(/-/g,'+').replace(/_/g,'/')+pad);return Uint8Array.from(bin,c=>c.charCodeAt(0));}
async function loadPushStatus(){
 if(demo||demoAccount)return;
 try{
  let ep='';
  if(pushBrowserReady()){try{const reg=await navigator.serviceWorker.ready;const sub=await reg.pushManager.getSubscription();ep=sub?.endpoint||'';}catch{}}
  const res=await fetch('/api/push/status'+(ep?'?endpoint='+encodeURIComponent(ep):''),{cache:'no-store'});
  if(!res.ok)return;
  const data=await res.json();
  pushState={...pushState,loaded:true,supported:Boolean(data.supported),publicKey:data.publicKey||'',enabled:Boolean(data.enabled),deviceSubscribed:Boolean(data.deviceSubscribed),deviceCount:Number(data.deviceCount||0),dailyReminder:data.dailyReminder!==false,remindTime:data.remindTime||'21:30',onlyWhenPending:data.onlyWhenPending!==false,classReminder:data.classReminder!==false,classLeadMinutes:Number(data.classLeadMinutes)||30,tuitionReminder:data.tuitionReminder!==false,tuitionDay:Number(data.tuitionDay)||28,endpoint:ep};
  if(view==='settings')render();
 }catch{}
}
function downloadReminderIcs(timeStr='21:30'){
 const [hh,mm]=timeStr.split(':');
 const stamp=today.replaceAll('-','');
 const ics=[
  'BEGIN:VCALENDAR',
  'VERSION:2.0',
  'PRODID:-//Hofuda//Nhac Ghi Chep//VI',
  'CALSCALE:GREGORIAN',
  'BEGIN:VEVENT',
  'UID:hofuda-daily-reminder-'+stamp+'@hofuda.truongdx.id.vn',
  'DTSTAMP:'+stamp+'T000000Z',
  'DTSTART;TZID=Asia/Ho_Chi_Minh:'+stamp+'T'+hh+mm+'00',
  'DURATION:PT15M',
  'RRULE:FREQ=DAILY',
  'SUMMARY:Hofuda · Nhắc ghi chép & điểm danh sổ lớp',
  'DESCRIPTION:Mở Hofuda để hoàn tất điểm danh và ghi chú buổi học hôm nay: https://hofuda.truongdx.id.vn/#calendar',
  'URL:https://hofuda.truongdx.id.vn/#calendar',
  'BEGIN:VALARM',
  'ACTION:DISPLAY',
  'DESCRIPTION:Nhắc ghi chép sổ lớp Hofuda',
  'TRIGGER:PT0M',
  'END:VALARM',
  'END:VEVENT',
  'END:VCALENDAR',
  ''
 ].join('\r\n');
 download('hofuda-nhac-ghi-chep-'+hh+'h'+mm+'.ics',ics,'text/calendar;charset=utf-8');
 toast('Đã tải lịch nhắc '+timeStr+' (.ics). Mở file để thêm vào Lịch điện thoại.');
}
async function pushApi(path,body){
 const res=await fetch('/api/push/'+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
 const data=await res.json();if(!res.ok)throw new Error(data.error||'Chưa xử lý được cài đặt thông báo.');return data;
}
function pushPrefs(){return {dailyReminder:pushState.dailyReminder,remindTime:pushState.remindTime,onlyWhenPending:pushState.onlyWhenPending,classReminder:pushState.classReminder,classLeadMinutes:pushState.classLeadMinutes,tuitionReminder:pushState.tuitionReminder,tuitionDay:pushState.tuitionDay};}
async function enablePushReminder(){
 if(pushState.busy)return;
 if(demoAccount)return toast('Hãy tạo tài khoản giáo viên miễn phí để bật nhắc tự động trên thiết bị.');
 if(!pushBrowserReady())return toast(isIOS()&&!isStandalone()?'Trên iPhone/iPad, hãy thêm Hofuda ra màn hình chính trước rồi mở lại từ đó để bật thông báo.':'Trình duyệt này chưa hỗ trợ Web Push. Bạn có thể dùng nút thêm nhắc vào Lịch (.ics).');
 if(!pushState.publicKey)return toast('Hệ thống chưa bật khóa thông báo Push.');
 pushState.busy=true;render();
 try{
  const perm=await Notification.requestPermission();
  if(perm!=='granted')throw new Error('Bạn chưa cho phép nhận thông báo. Hãy bật quyền Thông báo cho Hofuda trong cài đặt trình duyệt.');
  const reg=await navigator.serviceWorker.ready;
  let sub=await reg.pushManager.getSubscription();
  if(!sub)sub=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:b64uToBytes(pushState.publicKey)});
  const json=sub.toJSON();
  await pushApi('subscribe',{endpoint:json.endpoint,keys:json.keys,...pushPrefs()});
  pushState={...pushState,busy:false,enabled:true,deviceSubscribed:true,endpoint:json.endpoint,deviceCount:Math.max(1,pushState.deviceCount)};
  render();toast('Đã bật hệ thống thông báo nhắc tự động!');
 }catch(error){pushState.busy=false;render();toast(error.message);}
}
async function savePushReminder(){
 if(pushState.busy)return;
 pushState.busy=true;render();
 try{
  await pushApi('settings',pushPrefs());
  pushState.busy=false;render();toast('Đã lưu cài đặt thông báo nhắc.');
 }catch(error){pushState.busy=false;render();toast(error.message);}
}
async function testPushReminder(){
 if(pushState.busy)return;
 pushState.busy=true;render();
 try{
  await pushApi('test',{endpoint:pushState.endpoint});
  pushState.busy=false;render();toast('Đã gửi thông báo thử! Kiểm tra thanh thông báo của thiết bị.');
 }catch(error){pushState.busy=false;render();toast(error.message);}
}
async function disablePushReminder(){
 if(pushState.busy)return;
 pushState.busy=true;render();
 try{
  if(pushBrowserReady()){try{const reg=await navigator.serviceWorker.ready;const sub=await reg.pushManager.getSubscription();if(sub)await sub.unsubscribe();}catch{}}
  await pushApi('unsubscribe',{endpoint:pushState.endpoint});
  pushState={...pushState,busy:false,deviceSubscribed:false,endpoint:'',deviceCount:Math.max(0,pushState.deviceCount-1)};
  render();toast('Đã tắt thông báo nhắc trên thiết bị này.');
 }catch(error){pushState.busy=false;render();toast(error.message);}
}
let accountInfo={loaded:false,email:'',hasSecurityQuestions:false,recoveryUpdatedAt:null};
async function loadAccountInfo(){
 if(demo||demoAccount)return;
 try{
  const res=await fetch('/api/auth/account',{cache:'no-store'});
  if(!res.ok)return;
  const data=await res.json();
  accountInfo={loaded:true,email:data.email||'',hasSecurityQuestions:Boolean(data.hasSecurityQuestions),recoveryUpdatedAt:data.recoveryUpdatedAt||null};
  if(view==='settings')render();
 }catch{}
}
async function deriveAuthProof(password,email){
 const optRes=await fetch('/api/auth/options?email='+encodeURIComponent(email),{cache:'no-store'});
 const opt=await optRes.json();
 if(!optRes.ok||opt.iterations!==600000||!/^[a-f0-9]{32}$/.test(opt.salt))throw new Error('Không xác thực được thông tin tài khoản.');
 const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(password),'PBKDF2',false,['deriveBits']);
 const bytes=Uint8Array.from(opt.salt.match(/../g),x=>parseInt(x,16));
 const bits=new Uint8Array(await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',salt:bytes,iterations:opt.iterations},key,256));
 return Array.from(bits,x=>x.toString(16).padStart(2,'0')).join('');
}
function securityQuestionsForm(){
 openPanel(accountInfo.hasSecurityQuestions?'Đổi 3 câu hỏi bí mật':'Thiết lập 3 câu hỏi bí mật','Dùng để tự đặt lại mật khẩu nếu lỡ quên.',`<form id="security-questions-form"><p class="notice">Xác nhận mật khẩu hiện tại rồi trả lời 3 câu hỏi dưới đây. Nhập <strong>tiếng Việt có dấu</strong>, không phân biệt chữ hoa/thường.</p><input type="text" name="username" value="${esc(accountEmail)}" autocomplete="username" readonly tabindex="-1" aria-hidden="true" class="autofill-user">${field('Mật khẩu hiện tại','currentPassword','','password','required autocomplete="current-password" maxlength="200"')}${field('1. Tên học sinh mà bạn yêu quý nhất','sq1','','text','required autocomplete="off" data-lpignore="true" data-1p-ignore="true" maxlength="100" placeholder="Nhập câu trả lời…"')}${field('2. Tên ngôi trường mà bạn yêu quý nhất','sq2','','text','required autocomplete="off" data-lpignore="true" data-1p-ignore="true" maxlength="100" placeholder="Nhập câu trả lời…"')}${field('3. Tên người thầy/cô mà bạn yêu quý nhất','sq3','','text','required autocomplete="off" data-lpignore="true" data-1p-ignore="true" maxlength="100" placeholder="Nhập câu trả lời…"')}<button class="btn primary" type="submit">${icon('shield')} Lưu 3 câu hỏi bí mật</button></form>`);
}
function emailEditForm(){
 openPanel('Đổi email đăng nhập','Email dùng để đăng nhập và khôi phục mật khẩu.',`<form id="email-edit-form"><input type="text" name="username" value="${esc(accountEmail)}" autocomplete="username" readonly tabindex="-1" aria-hidden="true" class="autofill-user">${field('Mật khẩu hiện tại','currentPassword','','password','required autocomplete="current-password" maxlength="200"')}${field('Địa chỉ email mới','email',accountInfo.email||accountEmail||'','email','required autocomplete="off" data-lpignore="true" data-1p-ignore="true" maxlength="120" placeholder="Ví dụ: comai@gmail.com"')}<button class="btn primary" type="submit">${icon('check')} Lưu email mới</button></form>`);
}
const icons={home:'<path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1Z"/>',calendar:'<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 11h18"/>',book:'<path d="M12 6c-3-2-7-2-10-1v15c3-1 7-1 10 1 3-2 7-2 10-1V5c-3-1-7-1-10 1Zm0 0v15"/>',users:'<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2m20 0v-2a4 4 0 0 0-3-3.87M16 3a4 4 0 0 1 0 8"/><circle cx="9" cy="7" r="4"/>',wallet:'<path d="M20 8V5a2 2 0 0 0-2-2H5a3 3 0 0 0 0 6h15v11H5a3 3 0 0 1-3-3V6m18 7h-5v4h5"/>',check:'<path d="m5 12 4 4L19 6"/>',arrow:'<path d="M5 12h14m-6-6 6 6-6 6"/>',plus:'<path d="M12 5v14M5 12h14"/>',search:'<circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/>',clock:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',settings:'<path d="m9 3-1 3-3 1v4l-2 1 2 2v4l3 1 1 2h6l1-2 3-1v-4l2-2-2-1V7l-3-1-1-3Z"/><circle cx="12" cy="12" r="3"/>',left:'<path d="m14 6-6 6 6 6"/>',right:'<path d="m10 6 6 6-6 6"/>',download:'<path d="M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5"/>',upload:'<path d="M12 15V3m-5 5 5-5 5 5M4 16v5h16v-5"/>',copy:'<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',close:'<path d="m6 6 12 12M6 18 18 6"/>',bell:'<path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4"/>',shield:'<path d="M12 3 4 7v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V7Z"/><path d="m9 12 2 2 4-4"/>',menu:'<path d="M4 6h16M4 12h16M4 18h16"/>',more:'<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>'};
const icon=(name,cls='')=>`<svg class="${cls}" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name]||icons.book}</svg>`;
const btn=(label,action,cls='secondary',attrs='')=>`<button class="btn ${cls}" data-action="${action}" ${attrs}>${label}</button>`;
const cls=id=>state.classes.find(x=>x.id===id);
const stu=id=>state.students.find(x=>x.id===id);
const session=id=>state.sessions.find(x=>x.id===id);
const monthsTitle=()=>`Tháng ${Number(month.slice(5))}, ${month.slice(0,4)}`;
const initial=name=>(name||'?').replace(/\s*\([^)]*\)/g,'').trim().split(/\s+/).filter(Boolean).slice(-2).map(x=>x[0]).join('').toUpperCase()||'?';
const tag=(txt,color='gray')=>`<span class="badge ${color}">${esc(txt)}</span>`;
const empty=(title,desc,button='')=>`<div class="empty-state">${icon('book')}<h3>${title}</h3><p>${desc}</p>${button}</div>`;
const monthControl=()=>`<div class="month-control"><button class="icon-btn" data-action="month-prev" aria-label="Tháng trước">${icon('left')}</button><strong>${monthsTitle()}</strong><button class="icon-btn" data-action="month-next" aria-label="Tháng sau">${icon('right')}</button></div>`;
const selectedPlan=()=>classFilter.startsWith('plan:')?(state.supplementaryPlans||[]).find(p=>p.id===classFilter.slice(5)):null;
const studentInFilter=s=>!classFilter||(selectedPlan()?selectedPlan().participants.some(p=>p.studentId===s.id):s.classId===classFilter);
const sessionInFilter=s=>(!classFilter||(classFilter==='supplementary'?sessionIsSupplementary(s)||Boolean((s.extras||[]).length):selectedPlan()?s.planId===selectedPlan().id||(s.extras||[]).some(x=>x.planId===selectedPlan().id):s.classId===classFilter))&&(!s.archivedCancelBy||Boolean(classFilter));
const classSelect=(includeSupplementary=false)=>`<select class="select" id="class-filter" aria-label="Lọc theo lớp"><option value="">Tất cả lớp học</option>${includeSupplementary?`<option value="supplementary" ${classFilter==='supplementary'?'selected':''}>Tất cả buổi phụ đạo</option>`:''}${state.classes.filter(c=>!c.archivedAt||classFilter===c.id).map(c=>`<option value="${esc(c.id)}" ${classFilter===c.id?'selected':''}>${esc(c.name)} · Lớp chính${c.archivedAt?' (đã lưu trữ)':''}</option>`).join('')}${(state.supplementaryPlans||[]).filter(p=>!p.archivedAt||classFilter==='plan:'+p.id).map(p=>`<option value="plan:${esc(p.id)}" ${classFilter==='plan:'+p.id?'selected':''}>${esc(p.title)} · Phụ đạo${p.archivedAt?' (đã lưu trữ)':''}</option>`).join('')}</select>`;
function toast(message){const el=$('#toast');if(!el)return;el.textContent=message;el.classList.add('visible');clearTimeout(toastTimer);toastTimer=setTimeout(()=>el.classList.remove('visible'),3200);}
async function flushSaves(){
 if(flushPromise)return flushPromise;
 flushPromise=(async()=>{
  saving=true;updateSync();document.body.classList.add('saving');
  try{
   while(savedSeq<changeSeq){
    const targetSeq=changeSeq, targetState=state;
    const data=await persistence.save(persistedState,targetState,revision,workspaceKey,relational);
    revision=data.revision;
    persistedState=targetState;
    savedSeq=targetSeq;
   }
   saving=false;document.body.classList.remove('saving');updateSync();
   return true;
  }catch(e){
   saving=false;document.body.classList.remove('saving');
   state=persistedState;
   changeSeq=savedSeq;
   if(e.code==='d1_write_limit'){writeBlockedUntil=e.writeBlockedUntil;writeNotice=e.message;}
   render();
   if(activeSession)openSession(activeSession);
   updateSync();
   toast(e.message);
   return false;
  }finally{
   flushPromise=null;
  }
 })();
 return flushPromise;
}
async function commit(fn, message, after){
 if(authBusy)return false;
 if(writeBlockedUntil*1000>Date.now()){render();if(activeSession)openSession(activeSession);toast(writeNotice);return false;}
 const next=structuredClone(state);
 try{fn(next); const result=validateState(next); if(result===false || (Array.isArray(result)&&result.length))throw new Error('Dữ liệu chưa hợp lệ.');}catch(e){toast(e.message);return false;}
 const mySeq=++changeSeq;
 state=next;
 render();
 if(after)after();
 if(demo){persistedState=state;savedSeq=mySeq;if(message)toast('Đã cập nhật bản minh họa.');return true;}
 if(message)toast(message);
 const ok=await flushSaves();
 return ok&&savedSeq>=mySeq;
}
function updateSync(){const el=$('.sync-status');if(el)el.innerHTML=`<span class="sync-dot ${failed?'error':''}"></span>${saving?'Đang lưu…':failed?'Chưa kết nối':writeBlockedUntil*1000>Date.now()?'Tạm thời chỉ xem':demo?'Chế độ minh họa':'Đã lưu trên web'}`;}
function closeSidebar(){const sb=$('.sidebar'),bd=$('.sidebar-backdrop');if(sb)sb.classList.remove('open');if(bd)bd.classList.remove('open');}
function render(){
 const names={overview:'Tổng quan',calendar:'Lịch dạy',classes:'Lớp học',students:'Học sinh',tuition:'Học phí & khoản thu',settings:'Cài đặt & hướng dẫn'};
 const shortNames={overview:'Tổng quan',calendar:'Lịch dạy',classes:'Lớp học',students:'Học sinh',tuition:'Học phí'};
 $('#app').innerHTML=`<div class="app-shell"><div class="sidebar-backdrop" data-action="menu-close" aria-hidden="true"></div><aside class="sidebar"><div class="sidebar-head"><a class="brand" href="#overview"><span class="brand-mark">${icon('book')}</span><span>Hofuda</span></a><button class="icon-btn sidebar-close" data-action="menu-close" aria-label="Đóng menu">${icon('close')}</button></div><nav>${Object.keys(names).map((v,i)=>`<button class="nav-item ${view===v?'active':''}" data-view="${v}">${icon(['home','calendar','book','users','wallet','settings'][i],'nav-icon')}<span>${names[v]}</span></button>`).join('')}</nav><div class="sidebar-bottom">${demoAccount?`<div class="sidebar-demo"><div><strong>Chế độ dùng thử</strong><small>Phiên riêng trong 2 giờ</small></div>${btn('Khôi phục mẫu','demo-reset','sidebar-demo-btn small')}</div>`:''}${deferredInstallPrompt&&!isStandalone()?btn(icon('download')+' Cài ứng dụng Hofuda','pwa-install','sidebar-install small'):''}<div class="workspace-user"><span class="user-avatar">${esc(accountEmail?initial(accountEmail):'HF')}</span><div><strong>${esc(accountEmail||'Sổ lớp cá nhân')}</strong>${demoAccount?'<small>Phiên demo 2 giờ</small>':''}</div></div></div></aside><main class="main"><header class="topbar"><div class="breadcrumb"><button class="icon-btn mobile-nav-toggle" data-action="menu" aria-label="Mở menu">${icon('menu')}</button><span>Không gian giảng dạy</span><span class="breadcrumb-sep">/</span><strong>${names[view]}</strong></div><div class="actions"><span class="sync-status"></span><span class="user-avatar small">HF</span></div></header><div class="page-content" data-page="${view}">${writeBlockedUntil*1000>Date.now()?`<div class="banner"><span><strong>Tạm thời chỉ xem và sao lưu.</strong> ${esc(writeNotice)}</span>${btn(icon('download')+" Tải bản sao lưu","backup","secondary small")}</div>`:""}${demo?`<div class="banner"><span><strong>Bạn đang xem dữ liệu minh họa.</strong> Thử các thao tác trước khi nhập lớp của nhà mình.</span>${btn('Bắt đầu sử dụng '+icon('right'),'start-real','primary small')}</div>`:''}${({overview:overview,calendar:calendar,classes:classesPage,students:studentsPage,tuition:tuitionPage,settings:settingsPage}[view])()}</div></main><nav class="bottom-nav" aria-label="Điều hướng nhanh">${Object.keys(shortNames).map((v,i)=>`<button class="bottom-nav-item ${view===v?'active':''}" data-view="${v}">${icon(['home','calendar','book','users','wallet'][i],'nav-icon')}<span>${shortNames[v]}</span></button>`).join('')}</nav></div>`;
 updateSync();
}
function unpaidCount(){return state.invoices.filter(i=>i.month===month&&invoiceBalance(i)>0).length;}
function head(title,actions='',meta=''){return `<div class="page-head"><div><h1 class="page-title">${title}</h1>${meta}</div>${actions?`<div class="actions">${actions}</div>`:''}</div>`}
function overview(){
 const list=state.sessions.filter(s=>s.date.startsWith(month)&&s.status!=='cancelled');
 const completed=list.filter(s=>s.status==='completed');
 const invoices=state.invoices.filter(i=>i.month===month), total=invoices.reduce((a,i)=>a+i.total,0),paid=invoices.reduce((a,i)=>a+i.payments.reduce((n,p)=>n+p.amount,0),0);
 const todaySessions=state.sessions.filter(s=>s.date===today&&s.status!=='cancelled').sort((a,b)=>a.start.localeCompare(b.start));
 const upcoming=state.sessions.filter(s=>s.date>=today&&s.status!=='cancelled').sort((a,b)=>(a.date+a.start).localeCompare(b.date+b.start)).slice(0,4);
 const actual=state.students.filter(s=>s.active!==false).length;
 const stats=[['users',actual,'Học sinh đang học',`${state.classes.filter(c=>!c.archivedAt).length+(state.supplementaryPlans||[]).filter(p=>!p.archivedAt).length} lớp chính & phụ đạo`,'teal'],['calendar',completed.length,'Buổi đã hoàn thành',`Trong ${list.length} buổi của tháng`,'blue'],['wallet',money(paid),'Đã thu trong tháng',`Tổng đã lập: ${money(total)}`,'green'],['bell',invoices.filter(i=>!i.notifiedAt&&invoiceBalance(i)>0).length,'Chưa báo khoản thu',`${unpaidCount()} phiếu còn tiền chưa đóng`,'orange']];
 const pendingAttendance=list.filter(s=>s.date<=today&&(s.status!=='completed'||rosterForSession(state,s).some(st=>!s.attendance[st.id]||s.attendance[st.id].status==='pending'))).length;
 const hwTrack=trackHomework();
 const pendingHw=hwTrack?state.sessions.filter(s=>s.homeworkAssigned&&Object.values(s.attendance).some(a=>a.status==='present'&&(!a.submitted||!a.reviewed))).length:0;
 return head('Tổng quan',monthControl(),`<p class="date-heading">${dateText(today,{weekday:'long',day:'numeric',month:'long',year:'numeric'})}</p>`)+`<div class="stats-grid overview-stats">${stats.map(([ic,val,label,note,color])=>`<div class="stat-card"><div class="stat-top"><span class="stat-label">${label}</span><span class="stat-icon ${color}">${icon(ic)}</span></div><div class="stat-value ${ic==='wallet'?'is-money':''}">${val}</div><div class="stat-note">${note}</div></div>`).join('')}</div><div class="grid-main"><section class="card"><div class="card-head"><div><h2 class="card-title">Lịch dạy hôm nay ${tag(todaySessions.length+' buổi','teal')}</h2></div><button class="btn ghost small" data-view="calendar">Xem lịch ${icon('right')}</button></div><div class="session-list">${todaySessions.length?todaySessions.map(sessionCard).join(''):empty('Hôm nay chưa có lịch dạy','Bạn có thể mở lịch để tạo buổi học hoặc sắp xếp học bù.',btn('Mở lịch dạy '+icon('right'),'go-calendar','tinted'))}</div></section><section class="card"><div class="card-head"><div><h2 class="card-title">Cần xử lý</h2></div></div><div class="task-list"><button data-view="tuition" class="task-item"><span class="stat-icon orange">${icon('bell')}</span><span><strong>${invoices.filter(i=>!i.notifiedAt&&invoiceBalance(i)>0).length} phiếu chưa thông báo</strong><small>Soạn và theo dõi thông báo học phí</small></span>${icon('right')}</button><button data-view="tuition" class="task-item"><span class="stat-icon teal">${icon('wallet')}</span><span><strong>${money(total-paid)} chưa thu</strong><small>Theo các phiếu học phí đã lập</small></span>${icon('right')}</button><button class="task-item" data-action="session-pending"><span class="stat-icon blue">${icon('calendar')}</span><span><strong>${pendingAttendance} buổi chưa hoàn tất điểm danh</strong><small>Điểm danh học sinh và đánh dấu đã dạy</small></span>${icon('right')}</button>${hwTrack?`<button class="task-item" data-action="homework-pending"><span class="stat-icon blue">${icon('book')}</span><span><strong>${pendingHw} buổi cần theo dõi bài tập</strong><small>Kiểm tra nộp bài và gửi nhận xét</small></span>${icon('right')}</button>`:''}</div></section></div><section class="card upcoming-section"><div class="card-head"><div><h2 class="card-title">Những buổi học sắp tới</h2></div><button class="btn ghost small" data-view="calendar">Tất cả buổi học ${icon('right')}</button></div><div class="upcoming-grid">${upcoming.length?upcoming.map(s=>{let c=cls(s.classId);return `<button class="upcoming-card" data-action="session-open" data-id="${s.id}" title="${esc(sessionLabel(state,s))}" style="--event-color:${esc(c?.color||'#087e8b')}"><div class="upcoming-date">${dateText(s.date,{weekday:'short',day:'2-digit',month:'2-digit'})}${s.date===today?tag('Hôm nay','teal'):''}</div><h3>${esc(sessionLabel(state,s))}</h3><p>${icon('clock')} ${s.start} – ${s.end}</p><div class="upcoming-bottom"><span>${rosterForSession(state,s).length} học sinh</span>${icon('right')}</div></button>`}).join(''):empty('Sổ lớp đang chờ bạn','Thêm lớp học và học sinh để bắt đầu.',btn(icon('plus')+' Thêm lớp học','class-new','primary'))}</div></section>`;
}
function sessionCard(s){const c=cls(s.classId), roster=rosterForSession(state,s), present=roster.filter(st=>s.attendance[st.id]?.status==='present').length;return `<div class="session-card" style="--event-color:${esc(c?.color||'#087e8b')}"><div class="session-date"><strong>${s.start}</strong><span>${s.end}</span></div><div class="session-info"><div class="session-title">${esc(sessionLabel(state,s))}${sessionIsSupplementary(s)?tag('Phụ đạo','blue'):''} ${s.status==='cancelled'?tag('Đã hủy','gray'):s.status==='completed'?tag('Đã dạy','green'):tag('Theo lịch','teal')}</div><div class="session-meta">${esc(s.topic||c?.subject||'Chưa ghi nội dung buổi học')}</div><div class="session-meta">${icon('users')} ${present}/${roster.length} có mặt ${s.makeups.length?' · '+s.makeups.length+' học bù':''}${(s.extras||[]).length?' · '+(s.extras||[]).length+' phụ đạo':''}</div></div><button class="btn tinted small" data-action="session-open" data-id="${s.id}">Mở buổi học ${icon('right')}</button></div>`;}
function calendar(){
 const first=new Date(month+'-01T12:00:00+07:00'),offset=(first.getDay()+6)%7,start=new Date(first);start.setDate(first.getDate()-offset);const days=[];for(let i=0;i<42;i++){let d=new Date(start);d.setDate(start.getDate()+i);days.push(new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Ho_Chi_Minh',year:'numeric',month:'2-digit',day:'2-digit'}).format(d));}
 const visible=state.sessions.filter(sessionInFilter).sort((a,b)=>(a.date+a.start).localeCompare(b.date+b.start)),list=visible.filter(s=>s.date.startsWith(month));
 const selected=calendarSelectedDate.startsWith(month)?calendarSelectedDate:month===monthOf(today)?today:list[0]?.date||month+'-01',selectedSessions=list.filter(s=>s.date===selected);
 const pending=pendingMonthlySchedule(state,month),hasActiveClasses=state.classes.some(c=>!c.archivedAt&&c.active!==false);
 const generateText=pending.sessions&&pending.joins?`${monthsTitle()} có <strong>${pending.sessions} buổi</strong> và <strong>${pending.joins} lượt học ghép</strong> theo lịch cố định chưa tạo.`:pending.sessions?`${monthsTitle()} có <strong>${pending.sessions} buổi</strong> theo lịch cố định chưa tạo.`:`${monthsTitle()} có <strong>${pending.joins} lượt học ghép</strong> theo lịch cố định chưa bổ sung.`;
 const generateCta=pending.sessions?`${icon('plus')} Tạo ${pending.sessions} buổi ngay`:`${icon('plus')} Bổ sung lịch tháng`;
 const generateBar=pending.total?`<div class="schedule-generate-bar"><span>${generateText}</span>${btn(generateCta,'generate-month','primary small')}</div>`:'';
 const listEmpty=pending.total?empty('Chưa có buổi học trong tháng','Tạo lịch từ thời khóa biểu cố định của các lớp.',btn(generateCta,'generate-month','primary')):hasActiveClasses?empty('Chưa có buổi học trong tháng','Tháng này không còn buổi cố định nào cần tạo. Bạn có thể thêm một buổi học lẻ.',btn(icon('plus')+' Thêm buổi học','session-new','tinted')):empty('Chưa có buổi học trong tháng','Thêm lớp học trước để bắt đầu lên lịch dạy.',btn(icon('plus')+' Thêm lớp học','class-new','primary'));
 return head('Lịch dạy',btn(icon('plus')+' Thêm buổi học','session-new','primary'))+`<section class="card calendar-section"><div class="toolbar">${monthControl()}<div class="actions">${classSelect(true)}<div class="tabs"><button class="tab ${calendarMode==='month'?'active':''}" data-action="calendar-month">Tháng</button><button class="tab ${calendarMode==='list'?'active':''}" data-action="calendar-list">Danh sách</button></div></div></div>${generateBar}${calendarMode==='month'?`<div class="calendar-grid">${['Thứ 2','Thứ 3','Thứ 4','Thứ 5','Thứ 6','Thứ 7','Chủ nhật'].map((d,i)=>`<div class="weekday"><span class="weekday-full">${d}</span><span class="weekday-short" aria-hidden="true">${i===6?'CN':'T'+(i+2)}</span></div>`).join('')}${days.map(d=>{const sessions=visible.filter(s=>s.date===d),current=d.startsWith(month);return `<div class="day-cell ${current?'':'outside'} ${d===today?'today':''} ${d===selected?'selected':''}"><span class="day-number">${Number(d.slice(-2))}</span><button class="mobile-day" data-action="calendar-day" data-value="${d}" aria-label="${esc(dateText(d,{weekday:'long',day:'numeric',month:'long'}))}, ${sessions.length} buổi học" aria-pressed="${d===selected}" ${current?'':'disabled'}><span class="mobile-day-number">${Number(d.slice(-2))}</span><span class="calendar-dots" aria-hidden="true">${sessions.slice(0,3).map(s=>`<i class="${s.status==='cancelled'?'cancelled':''}" style="--event-color:${esc(cls(s.classId)?.color||'#087e8b')}"></i>`).join('')}</span><span class="mobile-day-count">${sessions.length?sessions.length+' buổi':''}</span></button>${sessions.map(s=>`<button class="calendar-event ${s.status==='cancelled'?'cancelled':''}" data-action="session-open" data-id="${s.id}" style="--event-color:${esc(cls(s.classId)?.color||'#087e8b')}"><strong>${s.start} · ${esc(sessionLabel(state,s))}</strong><small>${s.status==='cancelled'?'Đã hủy':s.status==='completed'?'Đã dạy':s.date!==s.originalDate?'Đã đổi lịch':s.end}${s.makeups.length?' · '+s.makeups.length+' học bù':''}${(s.extras||[]).length?' · '+(s.extras||[]).length+' phụ đạo':''}</small></button>`).join('')}</div>`}).join('')}</div><div class="mobile-day-agenda"><p class="calendar-help">Chạm ngày để xem chi tiết các buổi học.</p><div class="card-head"><h2 class="card-title">${dateText(selected,{weekday:'long',day:'2-digit',month:'2-digit'})}</h2>${tag(selectedSessions.length+' buổi','teal')}</div><div class="session-list">${selectedSessions.length?selectedSessions.map(sessionCard).join(''):empty('Ngày này chưa có buổi học','Chọn ngày có dấu chấm để xem lịch.')}</div></div>`:`<div class="session-list">${list.length?list.map(s=>`<div class="list-date">${dateText(s.date,{weekday:'long',day:'numeric',month:'numeric'})}</div>${sessionCard(s)}`).join(''):listEmpty}</div>`}</section><p class="footnote">${icon('clock')} Đổi lịch chỉ áp dụng cho buổi được chọn. Lịch định kỳ của lớp được giữ nguyên.</p>`;
}
const dayName=d=>d===7?'Chủ nhật':'Thứ '+(d+1);
const displaySlots=record=>record.mode==='join'?classSlots(cls(record.classId)).filter(x=>record.days.includes(x.day)):classSlots(record);
const scheduleHTML=record=>displaySlots(record).map(x=>`<div class="schedule-line"><span>${dayName(x.day)}</span><strong>${esc(x.start)}–${esc(x.end)}</strong></div>`).join('');
const archiveTabs=(kind,archived)=>`<div class="tabs"><button class="tab ${!archived?'active':''}" data-action="archive-tab" data-kind="${kind}" data-value="active">Đang quản lý</button><button class="tab ${archived?'active':''}" data-action="archive-tab" data-kind="${kind}" data-value="archived">Đã lưu trữ</button></div>`;
function scheduleEditor(record){return `<div class="field"><span>Thứ học &amp; giờ học từng buổi</span><div class="weekday-slots">${[1,2,3,4,5,6,7].map(day=>{const slot=classSlots(record).find(x=>x.day===day),enabled=Boolean(slot);return `<div class="weekday-slot"><label class="day-choice"><input type="checkbox" name="days" value="${day}" data-schedule-day="${day}" ${enabled?'checked':''}>${dayName(day)}</label><div class="slot-times"><label><span>Từ</span><input type="time" name="start_${day}" aria-label="${dayName(day)} bắt đầu" value="${esc(slot?.start||record.start||'17:30')}" ${enabled?'required':'disabled'}></label><label><span>Đến</span><input type="time" name="end_${day}" aria-label="${dayName(day)} kết thúc" value="${esc(slot?.end||record.end||'19:30')}" ${enabled?'required':'disabled'}></label></div></div>`}).join('')}</div></div>`;}
const readSchedule=f=>f.getAll('days').map(Number).map(day=>({day,start:String(f.get('start_'+day)||f.get('start')||''),end:String(f.get('end_'+day)||f.get('end')||'')}));
function classesPage(){
 const records=[...state.classes.map(c=>({record:c,kind:'class',name:c.name})),...(state.supplementaryPlans||[]).map(p=>({record:p,kind:'plan',name:p.title}))].filter(x=>Boolean(x.record.archivedAt)===classesArchived);
 return head('Lớp học',btn(icon('plus')+' Thêm lớp phụ đạo','weekly-new','tinted')+btn(icon('plus')+' Thêm lớp chính','class-new','primary'))+`<div class="section-head">${archiveTabs('classes',classesArchived)}</div><div class="class-grid">${records.length?records.map(({record:c,kind,name})=>{const auxiliary=kind==='plan',running=auxiliary&&planRunning(c),students=auxiliary?c.participants.map(x=>stu(x.studentId)).filter(Boolean):state.students.filter(s=>s.classId===c.id&&s.active!==false);return `<section class="card class-card" style="--event-color:${esc(c.color||'#587cb0')}"><div class="class-card-top">${tag(auxiliary?'Lớp phụ đạo':'Lớp chính',auxiliary?'blue':'teal')}${tag(students.length+' học sinh','gray')}${auxiliary&&!c.archivedAt&&!running?tag('Đã ngừng','gray'):''}</div><h2>${esc(name)}</h2><p class="muted">${auxiliary?(c.mode==='join'?'Học ghép · '+esc(cls(c.classId)?.name):'Học riêng / nhóm nhỏ'):esc(c.subject||'Lớp học thêm')}${c.archivedAt?' · Đã lưu trữ':c.active===false||(auxiliary&&!running)?' · Đã ngừng':''}</p><div class="class-schedule">${c.startDate?'Từ '+dateText(c.startDate)+(c.endDate?' đến '+dateText(c.endDate):''):''}${scheduleHTML(c)}</div><div class="class-fee">${auxiliary?c.participants.map(x=>`<div class="schedule-line"><span>${esc(stu(x.studentId)?.name)}</span><strong>${money(x.rate)} / buổi</strong></div>`).join(''):`<span class="muted">Học phí mặc định</span><strong>${money(c.rate)}<small> / buổi</small></strong>`}</div><div class="class-card-actions">${btn('Xem học sinh','class-students','ghost small',`data-id="${auxiliary?'plan:':''}${esc(c.id)}"`)}${c.archivedAt?btn('Khôi phục','entity-restore','secondary small',`data-kind="${kind}" data-id="${esc(c.id)}"`):auxiliary?(running?btn('Ngừng lịch','weekly-stop','secondary small',`data-id="${esc(c.id)}"`):''):btn('Chỉnh sửa','class-edit','secondary small',`data-id="${esc(c.id)}"`)}${!c.archivedAt?btn('Xóa lớp','entity-delete','danger small',`data-kind="${kind}" data-id="${esc(c.id)}"`):''}</div></section>`}).join(''):empty(classesArchived?'Chưa có lớp đã lưu trữ':'Tạo lớp học đầu tiên','Thêm lớp chính hoặc một lớp phụ đạo hàng tuần.')}</div>`;
}
function studentsPage(){const q=searchFold(filter);const rows=state.students.filter(s=>Boolean(s.archivedAt)===studentsArchived&&studentInFilter(s)&&(!q||q.split(/\s+/).every(t=>searchFold(s.name+' '+s.parentName+' '+s.phone).includes(t))));return head('Học sinh',btn(icon('plus')+' Thêm học sinh','student-new','primary'))+`<div class="section-head">${monthControl()}</div><section class="card"><div class="toolbar">${archiveTabs('students',studentsArchived)}<label class="search">${icon('search')}<input id="student-search" placeholder="Tìm tên học sinh, phụ huynh, số điện thoại…" value="${esc(filter)}"></label>${classSelect()}</div><div class="table-wrap desktop-table-wrap"><table class="data-table mobile-records student-records" role="table"><thead><tr><th>Học sinh</th><th>Lớp học</th><th>Phụ huynh</th><th>Học phí / buổi</th><th>Trạng thái</th><th></th></tr></thead><tbody>${rows.map(s=>`<tr class="student-click-row" data-action="student-open" data-id="${esc(s.id)}"><td class="record-identity"><div class="name-cell"><span class="avatar">${esc(initial(s.name))}</span><div><button class="student-name-button" data-action="student-open" data-id="${esc(s.id)}">${esc(s.name)}</button><small>Từ ${dateText(s.joinedAt)}</small></div></div></td><td data-label="Lớp học">${tag(cls(s.classId)?.name||'Chưa xếp lớp','teal')}${studentPlanSummary(s.id)}</td><td data-label="Phụ huynh"><strong>${esc(s.parentName||'Chưa có thông tin')}</strong><small class="muted">${esc(s.phone)}</small></td><td data-label="Học phí / buổi" class="money">${money(effectiveRate(state,s.id))}</td><td data-label="Trạng thái">${s.archivedAt?tag('Đã lưu trữ'):s.active===false?tag('Đã ngừng học'):tag('Đang học','green')}</td><td class="record-actions">${btn('Chi tiết tháng','student-open','ghost small',`data-id="${s.id}"`)}</td></tr>`).join('')}</tbody></table>${rows.length?'':empty('Chưa tìm thấy học sinh','Thêm học sinh hoặc thử bộ lọc khác.')}</div><div class="m-list m-student-list">${rows.length?rows.map(s=>`<article class="m-card m-student-card" data-action="student-open" data-id="${esc(s.id)}"><span class="avatar">${esc(initial(s.name))}</span><div class="m-student-body"><div class="m-student-row1"><strong>${esc(s.name)}</strong><span class="money m-rate">${money(effectiveRate(state,s.id))}<small>/buổi</small></span></div><div class="m-student-meta">${tag(cls(s.classId)?.name||'Chưa xếp lớp','teal')}${s.archivedAt?tag('Đã lưu trữ'):s.active===false?tag('Ngừng học'):''}${s.parentName?`<span class="m-meta-txt">${esc(s.parentName)}</span>`:''}</div>${studentPlanSummary(s.id)}</div><span class="m-chevron" aria-hidden="true">${icon('right')}</span></article>`).join(''):empty('Chưa tìm thấy học sinh','Thêm học sinh hoặc thử bộ lọc khác.')}</div><div class="table-footer">Hiển thị ${rows.length} học sinh</div></section>`;}
function tuitionPage(){
 const invoices=state.invoices.filter(i=>i.month===month),total=invoices.reduce((a,i)=>a+i.total,0),paid=invoices.reduce((a,i)=>a+i.payments.reduce((n,p)=>n+p.amount,0),0);
 const rows=state.students.filter(s=>s.active!==false||invoices.some(i=>i.studentId===s.id)||state.sessions.some(x=>x.date.startsWith(month)&&x.attendance[s.id]?.status==='present')).filter(studentInFilter).map(s=>({s,i:invoices.find(i=>i.studentId===s.id),draft:computeInvoice(state,s.id,month)})).filter(({i})=>tuitionFilter==='all'||tuitionFilter==='unbilled'&&!i||tuitionFilter==='unnotified'&&i&&!i.notifiedAt&&invoiceBalance(i)>0||tuitionFilter==='unpaid'&&i&&invoiceBalance(i)>0||tuitionFilter==='paid'&&i&&invoiceBalance(i)<=0);
 return head('Học phí & khoản thu',btn(icon('plus')+' Thêm khoản thu','charge-new','tinted')+btn(icon('download')+' Xuất Excel (CSV)','export-csv','secondary')+btn(icon('plus')+' Lập phiếu tháng','invoices-create','primary'))+`<div class="section-head">${monthControl()}${classSelect()}</div><div class="stats-grid tuition-stats"><div class="stat-card"><span class="stat-label">Tổng đã lập phiếu</span><div class="stat-value">${money(total)}</div><span class="stat-note">${invoices.length} phiếu học phí và khoản thu</span></div><div class="stat-card"><span class="stat-label">Đã thu</span><div class="stat-value teal-text">${money(paid)}</div><span class="stat-note">${invoices.filter(i=>invoiceBalance(i)<=0).length} phiếu đã đóng đủ</span></div><div class="stat-card"><span class="stat-label">Còn phải thu</span><div class="stat-value orange-text">${money(total-paid)}</div><span class="stat-note">${invoices.filter(i=>invoiceBalance(i)>0).length} phiếu chưa đóng đủ</span></div></div><section class="card m-grouped-host"><div class="toolbar"><div class="tabs fee-tabs">${[['all','Tất cả'],['unbilled','Chưa lập phiếu'],['unnotified','Chưa thông báo'],['unpaid','Chưa đóng đủ'],['paid','Đã đóng đủ']].map(([v,t])=>`<button class="tab ${tuitionFilter===v?'active':''}" data-action="tuition-filter" data-id="${v}">${t}</button>`).join('')}</div></div><div class="table-wrap desktop-table-wrap"><table class="data-table mobile-records tuition-records" role="table"><thead><tr><th>Học sinh</th><th>Số buổi</th><th>Tổng phiếu</th><th>Còn thiếu</th><th>Thông báo</th><th>Đóng tiền</th><th></th></tr></thead><tbody>${rows.map(({s,i,draft})=>{const amount=invoiceTotals(i||draft);return `<tr class="student-click-row" data-action="student-open" data-id="${esc(s.id)}"><td class="record-identity"><div class="name-cell"><span class="avatar">${esc(initial(s.name))}</span><div><button class="student-name-button" data-action="student-open" data-id="${esc(s.id)}">${esc(s.name)}</button><small>${esc(cls(s.classId)?.name)}</small></div></div></td><td data-label="Số buổi">${(i||draft).lines.filter(l=>l.sessionId).length} buổi</td><td data-label="Tổng phiếu" class="money">${money((i||draft).total)}${!i?'<small class="muted">Tạm tính</small>':amount.charges||amount.adjustments?`<small class="muted">Học: ${money(amount.tuition)}</small><small class="muted">Thu thêm: ${money(amount.charges)}${amount.adjustments?' · Điều chỉnh: '+money(amount.adjustments):''}</small>`:''}</td><td data-label="Còn thiếu" class="money">${i?money(invoiceBalance(i)):'—'}</td><td data-label="Thông báo">${i?.notifiedAt?tag('Đã thông báo','green'):tag(i?'Chưa thông báo':'Chưa lập phiếu',i?'orange':'gray')}</td><td data-label="Đóng tiền">${!i?tag('Chưa lập phiếu'):invoiceBalance(i)<=0?tag('Đã đóng đủ','green'):i.payments.length?tag('Đóng một phần','blue'):tag('Chưa đóng','orange')}</td><td class="record-actions">${btn(i?'Mở phiếu '+icon('right'):icon('plus')+' Lập phiếu','invoice-open',i?'tinted small':'primary small',`data-id="${esc(s.id)}"`)}</td></tr>`}).join('')}</tbody></table>${rows.length?'':empty('Chưa có phiếu trong bộ lọc','Điểm danh hoặc thêm khoản thu cho học sinh để bắt đầu.')}</div><div class="m-list m-tuition-list">${rows.length?rows.map(({s,i,draft})=>{const src=i||draft,sessionsCount=src.lines.filter(l=>l.sessionId).length,amount=invoiceTotals(src),bal=i?invoiceBalance(i):null,isPaid=i&&bal<=0,isDue=i&&bal>0;return `<article class="m-card m-tuition-card ${isDue?'is-due':isPaid?'is-paid':''}"><div class="m-tuition-top" data-action="invoice-open" data-id="${esc(s.id)}"><span class="avatar">${esc(initial(s.name))}</span><div class="m-tuition-id"><strong>${esc(s.name)}</strong><small>${esc(cls(s.classId)?.name||'Chưa xếp lớp')} · ${sessionsCount} buổi</small></div><div class="m-tuition-amt"><strong class="money ${isDue?'orange-text':isPaid?'teal-text':''}">${money(src.total)}</strong><small class="${isDue?'m-due-txt':isPaid?'m-paid-txt':'m-draft-txt'}">${!i?'Tạm tính':isPaid?'Đã đóng đủ':'Còn '+money(bal)}</small></div></div><div class="m-tuition-foot"><div class="m-chips">${i?.notifiedAt?tag('Đã báo','green'):i?tag('Chưa báo','orange'):tag('Chưa lập','gray')}${i&&amount.charges?`<span class="m-sub-pill">+${money(amount.charges)}</span>`:''}${i&&isDue&&i.payments.length?tag('Đóng 1 phần','blue'):''}</div><div class="m-foot-actions"><button class="m-ghost-link" data-action="student-open" data-id="${esc(s.id)}">Lịch học</button><button class="m-pill-cta ${i?'':'is-new'}" data-action="invoice-open" data-id="${esc(s.id)}">${i?'Mở phiếu '+icon('right'):icon('plus')+' Lập phiếu'}</button></div></div></article>`;}).join(''):empty('Chưa có phiếu trong bộ lọc','Điểm danh hoặc thêm khoản thu cho học sinh để bắt đầu.')}</div></section><div class="notice">${icon('check')}<div><strong>Học phí và khoản thu thêm được ghi riêng.</strong><p>Buổi nghỉ/hủy không tính phí; phụ đạo chỉ tính khi có mặt. Tiền học liệu và các khoản thu khác không làm tăng số buổi. Khi phát sinh khoản mới sau lúc đã báo phí, cần gửi lại thông báo cho phụ huynh.</p></div></div>`;
}

function settingsPage(){
 const iosNeedsInstall=isIOS()&&!isStandalone();
 const accountCard=!demo&&!demoAccount?`<hr><h3>${icon('shield')} Tài khoản &amp; khôi phục mật khẩu</h3><p class="muted">Thiết lập 3 câu hỏi bí mật để tự đặt lại mật khẩu nếu lỡ quên mà không cần liên hệ hỗ trợ.</p><div class="account-meta"><div><span>Email</span><strong>${esc(accountInfo.email||accountEmail||'—')}</strong></div><div><span>Câu hỏi bí mật</span>${accountInfo.loaded?(accountInfo.hasSecurityQuestions?tag('Đã thiết lập','green'):tag('Chưa thiết lập — nên thiết lập ngay','orange')):tag('Đang kiểm tra…','gray')}</div></div><div class="quick-actions">${btn(icon('shield')+(accountInfo.hasSecurityQuestions?' Đổi câu hỏi bí mật':' Thiết lập 3 câu hỏi bí mật'),'security-questions-open',accountInfo.hasSecurityQuestions?'tinted small':'primary small')}${btn('Đổi email','email-edit-open','secondary small')}<a class="btn ghost small" href="/login?password=1">Đổi mật khẩu</a></div>`:'';
 const reminderCard=`<hr><h3>${icon('bell')} Thông báo nhắc lịch dạy, ghi chép &amp; học phí</h3><p class="muted">Tự động gửi thông báo về điện thoại hoặc máy tính để bạn không quên giờ lên lớp, điểm danh cuối ngày hay nhắc thu học phí.</p><div class="reminder-group"><label class="check-label"><input type="checkbox" id="remind-class" ${pushState.classReminder?'checked':''}> <strong>Nhắc lịch dạy trước giờ lên lớp</strong></label>${pushState.classReminder?`<div class="form-grid"><label class="field"><span>Nhắc trước khi bắt đầu</span><select id="remind-class-lead">${CLASS_LEADS.map(([v,lbl])=>`<option value="${v}" ${pushState.classLeadMinutes===v?'selected':''}>${lbl}</option>`).join('')}</select></label></div>`:''}</div><div class="reminder-group"><label class="check-label"><input type="checkbox" id="remind-daily" ${pushState.dailyReminder?'checked':''}> <strong>Nhắc ghi chép &amp; điểm danh cuối ngày</strong></label>${pushState.dailyReminder?`<div class="form-grid"><label class="field"><span>Giờ nhắc (giờ Việt Nam)</span><select id="remind-time">${REMIND_TIMES.map(t=>`<option value="${t}" ${pushState.remindTime===t?'selected':''}>${t}</option>`).join('')}</select></label></div><label class="check-label sub-check"><input type="checkbox" id="remind-pending" ${pushState.onlyWhenPending?'checked':''}> Chỉ nhắc những ngày có buổi dạy chưa hoàn tất điểm danh</label>`:''}</div><div class="reminder-group"><label class="check-label"><input type="checkbox" id="remind-tuition" ${pushState.tuitionReminder?'checked':''}> <strong>Nhắc lập phiếu &amp; thu học phí hàng tháng</strong></label>${pushState.tuitionReminder?`<div class="form-grid"><label class="field"><span>Ngày nhắc (gửi lúc 09:00 sáng)</span><select id="remind-tuition-day">${TUITION_DAYS.map(([v,lbl])=>`<option value="${v}" ${pushState.tuitionDay===v?'selected':''}>${lbl}</option>`).join('')}</select></label></div><p class="muted small-text">Chỉ gửi khi còn học sinh chưa lập phiếu hoặc chưa đóng đủ học phí.</p>`:''}</div>${iosNeedsInstall?'<p class="notice"><strong>iPhone / iPad:</strong> Hãy bấm <em>Chia sẻ → Thêm vào MH chính</em>, rồi mở Hofuda từ màn hình chính để bật thông báo Push trực tiếp.</p>':''}${demoAccount?'<p class="muted">Chế độ dùng thử không lưu lịch Push tự động. Hãy tạo tài khoản miễn phí để dùng, hoặc tải lịch nhắc <code>.ics</code> bên dưới.</p>':pushState.deviceSubscribed?`<p>${tag('Đã bật thông báo trên thiết bị này','green')}</p><div class="quick-actions">${btn(icon('check')+' Lưu cài đặt nhắc','push-save','primary small',pushState.busy?'disabled':'')}${btn(icon('bell')+' Gửi thử thông báo','push-test','tinted small',pushState.busy?'disabled':'')}${btn('Tắt thông báo','push-disable','danger small',pushState.busy?'disabled':'')}</div>`:`<div class="quick-actions">${btn(icon('bell')+' Bật thông báo nhắc tự động','push-enable','primary',(pushState.busy||!pushState.supported&&pushState.loaded)?'disabled':'')}</div>`}<div class="quick-actions">${btn(icon('plus')+' Thêm nhắc '+pushState.remindTime+' vào Lịch điện thoại (.ics)','reminder-ics','secondary small')}</div>`;
 return head('Cài đặt & hướng dẫn')+`<div class="grid-main"><section class="card"><div class="card-head"><h2 class="card-title">Bắt đầu trong 4 bước</h2></div><div class="guide-list"><div><b>01</b><span><strong>Thêm lớp và lịch học</strong><p>Đặt thứ học, giờ học và học phí mỗi buổi. Sang tháng mới, mở Lịch dạy để tạo nhanh các buổi học từ thời khóa biểu cố định.</p></span></div><div><b>02</b><span><strong>Thêm học sinh</strong><p>Chọn lớp, ngày bắt đầu và đơn giá riêng nếu cần. Có thể lưu số điện thoại phụ huynh.</p></span></div><div><b>03</b><span><strong>Điểm danh sau mỗi buổi</strong><p>Mở buổi học, đánh dấu có mặt hoặc nghỉ; ghi nội dung và bài tập. Có thể bật thêm theo dõi nộp bài từng học sinh ở mục Cài đặt.</p></span></div><div><b>04</b><span><strong>Lập học phí cuối tháng</strong><p>Kiểm tra điểm danh, lập phiếu, sao chép thông báo để gửi phụ huynh, rồi ghi nhận đã báo và từng lần thu tiền.</p></span></div></div><div class="padded"><div class="quick-actions"><a class="btn secondary small" href="/huong-dan">Hướng dẫn chi tiết &amp; FAQ</a><a class="btn ghost small" href="/bao-mat">Quyền riêng tư &amp; Điều khoản</a></div></div></section><section class="card"><div class="card-head"><h2 class="card-title">Cài đặt &amp; dữ liệu</h2></div><div class="padded">${demoAccount?`<div class="notice"><strong>Phiên dùng thử demo (2 giờ)</strong><p>Mọi thao tác chỉ lưu tạm trong phiên hiện tại. Bạn có thể làm mới lại bộ dữ liệu mẫu bất cứ lúc nào.</p><div class="quick-actions" style="margin-top:10px">${btn('Khôi phục mẫu','demo-reset','tinted small')}</div></div><hr>`:''}<h3>${icon('book')} Theo dõi bài tập từng học sinh</h3><label class="check-label"><input type="checkbox" id="toggle-track-homework" ${trackHomework()?'checked':''}> Bật theo dõi nộp bài &amp; gửi nhận xét cho từng học sinh</label><p class="muted small-text">Mặc định ẩn để giao diện buổi học và Tổng quan gọn hơn. Bật khi bạn muốn tích trạng thái nộp bài, gửi nhận xét từng học sinh và hiện nhắc bài tập trên Tổng quan.</p><hr><h3>${icon('download')} Sao lưu &amp; khôi phục dữ liệu</h3><p class="muted">Tải bản sao JSON để lưu riêng hoặc chuyển lại vào sổ lớp. Nhập dữ liệu sẽ thay thế dữ liệu hiện tại sau khi xác nhận.</p><div class="quick-actions">${btn(icon('download')+' Tải bản sao lưu','backup','primary')}${btn(icon('upload')+' Nhập bản sao lưu','import','secondary')}</div><input id="import-file" type="file" accept="application/json,.json" hidden>${accountCard}${reminderCard}<hr><h3>Cài ứng dụng Hofuda (Web App)</h3>${isStandalone()?`<p>${tag('Đang mở dạng ứng dụng','green')}</p><p class="muted">Hofuda đang chạy toàn màn hình trên thiết bị của bạn và tự đồng bộ dữ liệu khi có mạng.</p>`:deferredInstallPrompt?`<p class="muted">Cài Hofuda ra màn hình chính để mở nhanh toàn màn hình như ứng dụng thật.</p><div class="quick-actions">${btn(icon('download')+' Cài đặt Hofuda','pwa-install','primary')}</div>`:`<p class="muted">Bạn có thể thêm Hofuda ra màn hình chính để dùng toàn màn hình như app cài sẵn:</p><ul class="pwa-guide"><li><strong>iPhone / iPad (Safari):</strong> Bấm nút <em>Chia sẻ</em> → chọn <em>Thêm vào MH chính</em>.</li><li><strong>Android (Chrome):</strong> Bấm nút menu <em>⋮</em> → chọn <em>Cài đặt ứng dụng</em>.</li><li><strong>Máy tính (Chrome / Edge):</strong> Bấm biểu tượng cài đặt ở cuối thanh địa chỉ.</li></ul>`}<hr><h3>Quy tắc học phí</h3><p class="muted">Đơn giá được lưu theo buổi khi điểm danh có mặt. Thay đơn giá học sinh chỉ áp dụng cho các lần điểm danh sau.</p><hr><h3>Thông báo phụ huynh</h3><p class="muted">App soạn nội dung để sao chép. Bạn tự gửi qua Zalo, SMS hoặc kênh đang dùng, sau đó đánh dấu đã thông báo.</p></div></section></div>`;
}
function openPanel(title,subtitle,body,footer='',wide=false,opts={}){
 const wasOpen=panelOpen;
 if(!wasOpen&&typeof history!=='undefined'&&typeof history.pushState==='function'){try{history.pushState({hofudaPanel:true},'');}catch{}}
 panelOpen=true;
 if(!wasOpen)lastFocus=document.activeElement;
 activeSession=null;activeDaySheet=null;activeModalSession=null;
 const overlay=$('#overlay');
 const existing=wasOpen&&overlay?.firstElementChild;
 if(existing&&existing.querySelector?.('.drawer-body')){
  const drawer=existing.querySelector('.drawer');
  if(drawer){drawer.className=`drawer ${wide?'wide':''}`.trim();drawer.setAttribute('aria-label',title.replace(/<[^>]*>/g,''));}
  const h2=existing.querySelector('.drawer-title-wrap h2');if(h2)h2.innerHTML=title;
  const sub=existing.querySelector('.drawer-title-wrap p');if(sub)sub.innerHTML=subtitle;
  const bodyEl=existing.querySelector('.drawer-body');
  const prevScroll=opts.preserveScroll?bodyEl.scrollTop:0;
  bodyEl.innerHTML=body;
  let footerEl=existing.querySelector('.drawer-footer');
  if(footer){if(!footerEl){footerEl=document.createElement('div');footerEl.className='drawer-footer';drawer.appendChild(footerEl);}footerEl.innerHTML=footer;}
  else if(footerEl)footerEl.remove();
  const modalHost=overlay.querySelector?.('.modal-host');
  if(modalHost)modalHost.innerHTML=opts.modal||'';
  bodyEl.scrollTop=prevScroll;
  if(opts.modal)$('.modal')?.focus();
  else if(!opts.preserveScroll&&drawer)drawer.focus();
  return;
 }
 overlay.innerHTML=`<div class="drawer-backdrop"><section class="drawer ${wide?'wide':''}" role="dialog" aria-modal="true" aria-label="${esc(title)}" tabindex="-1"><div class="drawer-head"><button class="mobile-back-btn" data-action="close" aria-label="Quay lại">${icon('left')}<span>Quay lại</span></button><div class="drawer-title-wrap"><h2>${title}</h2><p>${subtitle}</p></div><button class="icon-btn drawer-close-btn" data-action="close" aria-label="Đóng">${icon('close')}</button></div><div class="drawer-body">${body}</div>${footer?`<div class="drawer-footer">${footer}</div>`:''}</section></div><div class="modal-host">${opts.modal||''}</div>`;
 document.body.classList.add('dialog-open');(opts.modal?$('.modal'):$('.drawer'))?.focus();
}
function closePanel(fromPop=false){
 if(authBusy)return;
 const wasOpen=panelOpen;panelOpen=false;
 $('#overlay').innerHTML='';document.body.classList.remove('dialog-open');activeSession=null;activeDaySheet=null;activeModalSession=null;lastFocus?.focus();
 if(wasOpen&&!fromPop&&typeof history!=='undefined'&&history.state?.hofudaPanel){closingFromPop=true;try{history.back();}catch{closingFromPop=false;}}
}
function daySheetFilterLabel(){
 if(!classFilter)return '';
 if(classFilter==='supplementary')return 'Tất cả buổi phụ đạo';
 if(classFilter.startsWith('plan:'))return (state.supplementaryPlans||[]).find(p=>p.id===classFilter.slice(5))?.title||'';
 return cls(classFilter)?.name||'';
}
function daySheetMarkup(dateStr){
 const sessions=state.sessions.filter(s=>sessionInFilter(s)&&s.date===dateStr).sort((a,b)=>a.start.localeCompare(b.start));
 const filterLabel=daySheetFilterLabel();
 return `<div class="sheet-drag-zone" aria-hidden="true"><span class="sheet-handle"></span></div><div class="sheet-head"><div class="sheet-nav"><button class="icon-btn sheet-nav-btn" data-action="day-sheet-shift" data-value="-1" aria-label="Ngày trước">${icon('left')}</button><div class="sheet-title-wrap"><h2>${dateText(dateStr,{weekday:'long',day:'2-digit',month:'2-digit'})}</h2><div class="sheet-sub">${tag(sessions.length+' buổi',sessions.length?'teal':'gray')}${dateStr===today?tag('Hôm nay','green'):''}${filterLabel?`<span class="sheet-filter-note">${esc(filterLabel)}</span>`:''}</div></div><button class="icon-btn sheet-nav-btn" data-action="day-sheet-shift" data-value="1" aria-label="Ngày sau">${icon('right')}</button></div><button class="icon-btn sheet-close-btn" data-action="close" aria-label="Đóng">${icon('close')}</button></div><div class="sheet-body"><div class="session-list">${sessions.length?sessions.map(sessionCard).join(''):empty('Ngày này chưa có buổi học','Chạm nút bên dưới để thêm buổi học cho ngày này, hoặc chuyển sang ngày khác.')}</div></div><div class="sheet-footer">${btn(icon('plus')+' Thêm buổi học ngày này','session-new','tinted',`data-date="${dateStr}"`)}</div>`;
}
function bindDaySheetSwipe(sheet){
 if(!sheet||typeof sheet.addEventListener!=='function')return;
 let startY=0,startX=0,deltaY=0,dragging=false,canDrag=false,startTime=0;
 const reset=()=>{sheet.style.transition='';sheet.style.transform='';};
 sheet.addEventListener('touchstart',e=>{
  if(e.touches.length!==1)return;
  const body=sheet.querySelector('.sheet-body');
  const inHandle=Boolean(e.target.closest?.('.sheet-drag-zone, .sheet-head'));
  canDrag=inHandle||!body||body.scrollTop<=0;
  if(!canDrag)return;
  startY=e.touches[0].clientY;startX=e.touches[0].clientX;deltaY=0;dragging=false;startTime=Date.now();
 },{passive:true});
 sheet.addEventListener('touchmove',e=>{
  if(!canDrag||e.touches.length!==1)return;
  const dy=e.touches[0].clientY-startY,dx=e.touches[0].clientX-startX;
  if(!dragging){
   if(dy<=8||Math.abs(dx)>Math.abs(dy)){if(dy<0||Math.abs(dx)>10)canDrag=false;return;}
   dragging=true;sheet.style.transition='none';
  }
  deltaY=Math.max(0,dy);
  sheet.style.transform=`translateY(${deltaY}px)`;
 },{passive:true});
 const finish=()=>{
  if(!dragging){canDrag=false;return;}
  dragging=false;canDrag=false;
  const velocity=deltaY/Math.max(1,Date.now()-startTime);
  if(deltaY>75||velocity>0.55){
   sheet.style.transition='transform .16s ease-out';sheet.style.transform='translateY(100%)';
   setTimeout(()=>{if(activeDaySheet)closePanel();},150);
  }else{
   sheet.style.transition='transform .2s cubic-bezier(.22, 1, .36, 1)';sheet.style.transform='translateY(0)';
   setTimeout(reset,210);
  }
 };
 sheet.addEventListener('touchend',finish,{passive:true});
 sheet.addEventListener('touchcancel',()=>{dragging=false;canDrag=false;reset();},{passive:true});
}
function openDaySheet(dateStr){
 const wasOpen=panelOpen,prevDaySheet=activeDaySheet;
 if(!wasOpen&&typeof history!=='undefined'&&typeof history.pushState==='function'){try{history.pushState({hofudaPanel:true},'');}catch{}}
 panelOpen=true;
 if(!wasOpen)lastFocus=document.activeElement;
 activeSession=null;activeDaySheet=dateStr;
 const overlay=$('#overlay'),label='Lịch dạy '+dateText(dateStr,{weekday:'long',day:'2-digit',month:'2-digit'});
 const existing=wasOpen&&prevDaySheet&&overlay?.firstElementChild&&overlay.querySelector?.('.day-sheet');
 if(existing){
  existing.dataset.date=dateStr;
  existing.setAttribute?.('aria-label',label);
  existing.innerHTML=daySheetMarkup(dateStr);
  const bodyEl=existing.querySelector?.('.sheet-body');if(bodyEl)bodyEl.scrollTop=0;
  return;
 }
 overlay.innerHTML=`<div class="sheet-backdrop"><div class="sheet-scrim" data-action="close" aria-hidden="true"></div><section class="day-sheet" role="dialog" aria-modal="true" aria-label="${esc(label)}" tabindex="-1" data-date="${dateStr}">${daySheetMarkup(dateStr)}</section></div>`;
 document.body.classList.add('dialog-open');
 const sheet=$('.day-sheet');
 bindDaySheetSwipe(sheet);
 sheet?.focus();
}
const field=(label,name,value='',type='text',attrs='')=>`<label class="field"><span>${label}</span><input type="${type}" name="${name}" value="${esc(value)}" ${attrs}></label>`;
function classForm(id){
 const c=id?cls(id):{name:'',subject:'',days:[2,4],start:'17:30',end:'19:30',rate:100000,color:'#087e8b',startDate:today};
 const known=state.students.filter(s=>s.classId===id&&s.joinedAt).map(s=>s.joinedAt).concat(state.sessions.filter(s=>s.classId===id&&Object.values(s.attendance).some(a=>a.status==='present')).map(s=>s.date)).sort()[0];
 openPanel(id?'Chỉnh sửa lớp học':'Một lớp học mới','Đặt ngày bắt đầu để lịch không được sinh về trước.',`<form id="class-form" data-id="${id||''}">${field('Tên lớp','name',c.name,'text','required maxlength="80" placeholder="Ví dụ: Lớp K1"')}${field('Môn học / ghi chú','subject',c.subject,'text','maxlength="120"')}<div class="form-grid">${field('Ngày bắt đầu lớp','startDate',c.startDate||known||today,'date','required')}${field('Ngày kết thúc (nếu có)','endDate',c.endDate||'','date')}</div>${scheduleEditor(c)}<div class="form-grid">${field('Học phí / buổi (đ)','rate',c.rate,'number','required min="0" max="10000000" step="1"')}${field('Màu lớp','color',c.color,'color')}</div><p class="notice">Chỉ tạo lịch từ ngày bắt đầu lớp. Khi sửa ngày này, app loại các buổi trống sinh nhầm bên ngoài thời gian học; buổi đã ghi nhận hoặc đã lên phiếu được giữ để kiểm tra. Đổi giờ sẽ cập nhật các buổi trống chưa chỉnh riêng từ hôm nay; buổi đã có ghi nhận được giữ nguyên. Nếu thêm thứ học mới, mở Lịch dạy để tạo bổ sung các buổi còn thiếu của tháng.</p><div class="quick-actions"><button class="btn primary" type="submit">Lưu lớp học</button>${id?btn('Xóa lớp','entity-delete','danger',`type="button" data-kind="class" data-id="${esc(id)}"`):''}</div></form>`);
}

function studentForm(id){const available=state.classes.filter(c=>!c.archivedAt&&c.active!==false);if(!id&&!available.length){toast('Thêm lớp học trước để xếp lớp cho học sinh.');return classForm();}const defaultClass=cls(classFilter)&&!cls(classFilter).archivedAt&&cls(classFilter).active!==false?cls(classFilter):available[0];const s=id?stu(id):{name:'',classId:defaultClass.id,parentName:'',phone:'',joinedAt:today,rate:defaultClass.rate,active:true};openPanel(id?'Hồ sơ học sinh':'Thêm một học sinh','Thông tin cơ bản và đơn giá học phí của học sinh.',`<form id="student-form" data-id="${id||''}">${field('Họ và tên học sinh','name',s.name,'text','required maxlength="100" placeholder="Nguyễn Minh Anh"')}<label class="field"><span>Lớp học</span><select name="classId" id="student-class" ${id?'disabled':''}>${state.classes.filter(c=>!c.archivedAt||c.id===s.classId).map(c=>`<option value="${c.id}" ${c.id===s.classId?'selected':''}>${esc(c.name)}</option>`).join('')}</select></label><div class="form-grid">${field('Ngày bắt đầu học','joinedAt',s.joinedAt,'date','required')}${field('Học phí riêng / buổi (đ)','rate',s.id?effectiveRate(state,s.id):s.rate,'number','required min="0" max="10000000" step="1000"')}${field('Tên phụ huynh','parentName',s.parentName,'text','maxlength="100"')}${field('Số điện thoại','phone',s.phone,'tel','maxlength="30"')}</div>${id?`<label class="check-label"><input type="checkbox" name="active" ${s.active!==false?'checked':''}> Học sinh đang theo học</label><p class="muted">Ngừng học giữ lại lịch sử điểm danh và học phí. Lớp chính được giữ cố định để bảo toàn lịch sử. Dùng học bù khi học sinh cần học ở lớp khác.</p>`:''}<div class="quick-actions">${!s.archivedAt?'<button class="btn primary" type="submit">Lưu học sinh</button>':''}${id?btn(s.archivedAt?'Khôi phục học sinh':'Xóa học sinh',s.archivedAt?'entity-restore':'entity-delete',s.archivedAt?'secondary':'danger',`type="button" data-kind="student" data-id="${esc(id)}"`):''}</div></form>`);}
const weekText=days=>days.map(d=>d===7?'Chủ nhật':'Thứ '+(d+1)).join(', ');
const planRunning=p=>!p.archivedAt&&p.active!==false&&(!p.endDate||p.endDate>=today);
function readTutoringDraft(form){
 if(!form)return {...tutoringDraftMemory};const f=new FormData(form),draft={...tutoringDraftMemory};
 const isTutoring=form.id==='tutoring-form'||f.has('cadence')||f.has('title')||f.has('studentIds');
 for(const name of ['cadence','mode','title','classId','target','date','start','end','startDate','endDate','topic'])if(f.has(name))draft[name]=String(f.get(name)||'');
 if(f.has('days')||(isTutoring&&draft.cadence==='weekly'))draft.days=f.getAll('days').map(Number);
 if(f.has('start_1')||(isTutoring&&draft.cadence==='weekly'&&draft.mode==='private'))draft.slots=readSchedule(f);
 if(isTutoring){
  draft.selected=f.getAll('studentIds').map(String);draft.rateValues={...(draft.rateValues||{})};
  for(const st of state.students)if(f.has('rate_'+st.id))draft.rateValues[st.id]=f.get('rate_'+st.id);
 }
 return draft;
}
function tutoringFieldsMarkup(draft,cadence){
 const mode=draft.mode==='join'?'join':'private',c=state.classes.find(x=>x.id===draft.classId&&!x.archivedAt&&x.active!==false)||state.classes.find(x=>!x.archivedAt&&x.active!==false);
 const targets=state.sessions.filter(s=>!sessionIsSupplementary(s)&&s.status!=='cancelled'&&(s.date.startsWith(month)||s.id===draft.target)).sort((a,b)=>(a.date+a.start).localeCompare(b.date+b.start));
 const target=targets.find(s=>s.id===draft.target)||targets[0];
 const students=state.students.filter(st=>st.active!==false&&(mode!=='join'||(cadence==='weekly'?st.classId!==c.id:target&&st.classId!==target.classId&&!rosterForSession(state,target).some(x=>x.id===st.id))));
 tutoringDraftMemory={...draft,cadence,mode,classId:c.id,target:target?.id};
 const chosenDays=draft.days?.length?draft.days:(mode==='join'?c.days:[7]);
 const defaultDate=/^\d{4}-\d{2}-\d{2}$/.test(draft.date||'')?draft.date:(month===monthOf(today)?today:month+'-01');
 return `<form id="tutoring-form"><input type="hidden" name="cadence" value="${cadence}">${field(cadence==='weekly'?'Tên lớp phụ đạo':'Tên buổi phụ đạo','title',draft.title||'','text','required maxlength="120" placeholder="Ví dụ: Phụ đạo An / Kèm ôn kiểm tra"')}<label class="field"><span>Cách học</span><select name="mode" id="tutoring-mode"><option value="private" ${mode==='private'?'selected':''}>Học riêng / nhóm nhỏ</option><option value="join" ${mode==='join'?'selected':''}>Học ghép vào lớp khác</option></select></label>${mode==='private'||cadence==='weekly'?`<label class="field"><span>${mode==='join'?'Lớp học ghép':'Nội dung theo lớp'}</span><select name="classId" id="tutoring-class">${state.classes.filter(x=>!x.archivedAt&&x.active!==false).map(x=>`<option value="${esc(x.id)}" ${x.id===c.id?'selected':''}>${esc(x.name)}</option>`).join('')}</select></label>`:''}${cadence==='weekly'?(mode==='private'?scheduleEditor({days:chosenDays,slots:chosenDays.map(day=>draft.slots?.find(x=>x.day===day)||{day,start:draft.start||'14:00',end:draft.end||'15:30'}),start:'14:00',end:'15:30'}):`<div class="field"><span>Thứ học hàng tuần</span><div class="check-group">${c.days.map(d=>`<label><input type="checkbox" name="days" value="${d}" ${chosenDays.includes(d)?'checked':''}>${dayName(d)}</label>`).join('')}</div></div>`):mode==='private'?field('Ngày phụ đạo','date',defaultDate,'date','required'):`<label class="field"><span>Ca học ghép trong tháng</span><select name="target" id="tutoring-target" required>${targets.length?targets.map(s=>`<option value="${esc(s.id)}" ${s.id===target?.id?'selected':''}>${esc(sessionLabel(state,s))} · ${dateText(s.date)} · ${s.start}–${s.end}</option>`).join(''):'<option value="">Chưa có ca học phù hợp</option>'}</select></label>`}${mode==='private'&&cadence==='once'?`<div class="form-grid">${field('Bắt đầu','start',draft.start||'14:00','time','required')}${field('Kết thúc','end',draft.end||'15:30','time','required')}</div>`:cadence==='weekly'&&mode==='join'?`<div class="notice">Giờ theo từng thứ của ${esc(c.name)}:<div>${scheduleHTML(c)}</div></div>`:''}${cadence==='weekly'?`<div class="form-grid">${field('Áp dụng từ ngày','startDate',draft.startDate||today,'date','required')}${field('Kết thúc đến ngày (nếu có)','endDate',draft.endDate||'','date')}</div>`:''}${cadence==='once'&&mode==='private'?field('Nội dung dự kiến','topic',draft.topic||'','text','maxlength="500"'):''}<div class="picker-heading"><strong>Chọn học sinh tham gia</strong><span class="rate-hint">${mode==='private'?'Danh sách học sinh từ tất cả các lớp.':'Học sinh ở lớp khác chưa có trong ca được chọn.'}</span></div>${students.length?studentPicker(students,{rates:true,selected:draft.selected||[],rateValues:draft.rateValues||{}}):'<p class="notice">Chưa có học sinh phù hợp. Chọn lớp hoặc ca khác.</p>'}<p class="notice">${cadence==='weekly'?'Lưu một lần để dùng cho các tháng sau; app tạo ngay lịch cho tháng bắt đầu.':'Chỉ tạo một buổi vào ngày hoặc ca được chọn.'} Chỉ học sinh được tích chọn tham gia; có mặt mới tính phí theo đơn giá của buổi phụ đạo.</p>${students.length?`<button class="btn primary" type="submit">${cadence==='weekly'?'Lưu lớp phụ đạo':'Lưu buổi phụ đạo'}</button>`:''}</form>`;
}
function weeklyPlanForm(draft={}){
 draft={...tutoringDraftMemory,...draft,cadence:'weekly'};
 if(!state.classes.some(c=>!c.archivedAt&&c.active!==false))return classForm();
 if(!state.students.some(st=>st.active!==false)){toast('Thêm học sinh trước khi tạo lớp phụ đạo.');return studentForm();}
 openPanel('Thêm lớp phụ đạo cố định','Lặp lại hàng tuần và tự động tạo khi lập lịch tháng.',tutoringFieldsMarkup(draft,'weekly'),'',true);
}

function studentPanel(studentId,filterBy='all'){
 const st=stu(studentId);if(!st)return;
 const all=studentMonthSessions(state,studentId,month),rows=all.filter(x=>filterBy==='all'||x.status===filterBy),present=all.filter(x=>x.status==='present'),absent=all.filter(x=>x.status==='absent'),pending=all.filter(x=>x.status==='pending'),tuition=present.reduce((n,x)=>n+x.amount,0),invoice=state.invoices.find(i=>i.studentId===studentId&&i.month===month);
 const statusText={present:'Có mặt',absent:'Nghỉ',pending:'Chưa điểm danh',cancelled:'Buổi đã hủy'},kindText={regular:'Lớp chính',makeup:'Học bù',supplementary:'Phụ đạo'};
 const attr=`data-id="${esc(studentId)}"`;
 openPanel(esc(st.name),esc(cls(st.classId)?.name||'Học sinh')+' · '+monthsTitle(),`<div class="student-month-toolbar"><div class="month-control"><button class="icon-btn" data-action="student-month-prev" ${attr} aria-label="Tháng trước">${icon('left')}</button><strong>${monthsTitle()}</strong><button class="icon-btn" data-action="student-month-next" ${attr} aria-label="Tháng sau">${icon('right')}</button></div><div class="actions">${btn('Chỉnh thông tin','student-edit','secondary small',attr)}${btn(invoice?'Mở phiếu tháng '+icon('right'):icon('plus')+' Lập phiếu tháng','invoice-open','primary small',attr)}</div></div><div class="student-attendance-stats"><div><strong>${present.length}</strong><span>buổi có mặt</span></div><div><strong>${absent.length}</strong><span>buổi nghỉ</span></div><div><strong>${pending.length}</strong><span>chưa điểm danh</span></div></div><div class="notice"><strong>Học phí theo điểm danh: ${money(tuition)}</strong>${invoice?`<p>Phiếu đã lập (gồm khoản thu thêm): ${money(invoice.total)} · Còn thiếu: ${money(invoiceBalance(invoice))}</p>${invoiceChanged(state,invoice)?'<p>Điểm danh đã khác phiếu hiện tại. Mở phiếu và cập nhật từ điểm danh sau khi kiểm tra.</p>':''}`:'<p>Chưa lập phiếu tháng này. Số tiền trên chỉ tính các buổi đã có mặt.</p>'}</div><div class="tabs student-session-tabs">${[['all','Tất cả lịch'],['present','Có mặt'],['absent','Nghỉ'],['pending','Chưa điểm danh']].map(([value,label])=>`<button class="tab ${filterBy===value?'active':''}" data-action="student-session-filter" ${attr} data-value="${value}">${label}</button>`).join('')}</div><h3>Các buổi học trong ${monthsTitle().toLowerCase()}</h3><div class="student-session-list">${rows.length?rows.map(x=>`<section class="student-session-card"><div class="section-head"><strong>${dateText(x.date,{weekday:'short',day:'2-digit',month:'2-digit'})} · ${x.start}–${x.end}</strong>${tag(statusText[x.status],x.status==='present'?'green':x.status==='absent'?'orange':'gray')}</div><h4>${esc(x.title)}</h4><p class="rate-hint">${kindText[x.kind]}${x.recurring?' cố định':''} · Đơn giá ${money(x.rate)} · Tính phí ${money(x.amount)}</p><p>${esc(x.topic||'Chưa ghi nội dung buổi học.')}</p>${trackHomework()?(x.homeworkAssigned?`<p class="rate-hint">Bài tập: ${esc(x.homework||'Đã giao')}<br>${x.submitted?'Đã nộp':'Chưa nộp'} · ${x.reviewed?'Đã gửi nhận xét':'Chưa gửi nhận xét'}</p>`:''):(x.homework?`<p class="rate-hint">Bài tập: ${esc(x.homework)}</p>`:'')}${btn('Mở buổi học '+icon('right'),'session-open','tinted small',`data-id="${esc(x.sessionId)}"`)}</section>`).join(''):empty('Chưa có buổi trong bộ lọc','Chọn tháng hoặc trạng thái khác để xem lịch của học sinh.')}</div>`,'',true);
}

function stopWeeklyPlanForm(id){
 const p=(state.supplementaryPlans || []).find(p=>p.id===id);if(!p)return;
 openPanel('Ngừng lịch phụ đạo cố định',esc(p.title)+' · '+weekText(p.days),`<form id="weekly-stop-form" data-id="${esc(id)}">${field('Ngừng từ ngày','stopDate',today,'date','required')}<p class="notice">Các buổi phụ đạo chưa học từ ngày này được hủy; học sinh ghép chưa điểm danh sẽ được bỏ khỏi các ca đó. Buổi đã học, đã đổi lịch riêng hoặc đã có ghi nhận được giữ để bạn kiểm tra. Dữ liệu học phí và tiền đã đóng không bị xóa.</p><button class="btn primary" type="submit">Lưu ngày ngừng lịch</button></form>`);
}
function studentPlanSummary(studentId){
 const plans=(state.supplementaryPlans || []).filter(p=>planRunning(p)&&p.participants.some(x=>x.studentId===studentId));
 return plans.length?`<small class="student-weekly-note">Phụ đạo: ${plans.map(p=>displaySlots(p).map(x=>dayName(x.day)+' '+x.start+'–'+x.end).join(', ')).join('; ')}</small>`:'';
}

function studentPicker(students,{rates=false,selected=[],rateValues={}}={}){
 const selectedCount=students.filter(st=>selected.includes(st.id)).length;
 return `<div class="student-picker-wrap"><div class="student-picker-tools"><label class="search student-picker-search">${icon('search')}<input type="search" data-picker-search placeholder="Tìm tên học sinh hoặc tên lớp…" autocomplete="off" aria-label="Tìm học sinh"></label><span class="student-picker-count" data-picker-count>Đã chọn ${selectedCount}/${students.length}</span></div><div class="student-picker">${students.map(st=>{const className=cls(st.classId)?.name||'';return `<div class="student-option" data-search-text="${esc(searchFold(st.name+' '+className))}"><label class="check-label"><input type="checkbox" name="studentIds" value="${esc(st.id)}" ${selected.includes(st.id)?'checked':''}><span><strong>${esc(st.name)}</strong><small>${esc(className)}</small></span></label>${rates?`<label class="participant-rate"><span>Phí buổi này (đ)</span><input type="number" name="rate_${esc(st.id)}" value="${esc(rateValues[st.id]??effectiveRate(state,st.id))}" min="0" max="10000000" step="1" aria-label="Phí phụ đạo của ${esc(st.name)}"></label>`:''}</div>`;}).join('')}<div class="student-picker-empty" hidden>Không tìm thấy học sinh phù hợp.</div></div></div>`;
}
function chargeForm(studentId=''){
 const students=state.students.filter(st=>st.active!==false||st.id===studentId);
 if(!students.length){toast('Thêm học sinh trước khi thêm khoản thu.');return studentForm();}
 openPanel('Thêm khoản thu trong tháng',monthsTitle()+' · Thu cho đúng những học sinh được chọn.',`<form id="charge-form">${field('Tên khoản thu','label','Tiền học liệu','text','required maxlength="300" placeholder="Học liệu, sách, phiếu bài tập…"')}<div class="form-grid">${field('Số tiền mỗi học sinh (đ)','amount','','number','required min="1" max="100000000" step="1"')}${field('Ngày ghi khoản thu','date',month===monthOf(today)?today:month+'-01','date','required')}</div><div class="picker-heading"><strong>Chọn học sinh cần thu</strong><span class="rate-hint">Cùng số tiền cho mỗi học sinh được tích chọn.</span></div>${studentPicker(students,{selected:studentId?[studentId]:[]})}<p class="notice">Khoản này được ghi riêng trên phiếu tháng, không tăng số buổi học. Phiếu đã có tiền đóng sẽ giữ lịch sử thu; cần gửi lại thông báo nếu tổng tiền thay đổi.</p><button class="btn primary" type="submit">Thêm khoản thu cho học sinh đã chọn</button></form>`,'',true);
}

function sessionNew(defaultDateOrDraft={}){
 const activeClasses=state.classes.filter(c=>!c.archivedAt&&c.active!==false);
 if(!activeClasses.length)return classForm();
 const incoming=typeof defaultDateOrDraft==='string'?(/^\d{4}-\d{2}-\d{2}$/.test(defaultDateOrDraft)?{date:defaultDateOrDraft}:{}):(defaultDateOrDraft||{});
 const draft={...tutoringDraftMemory,...incoming};
 const tab=draft.tab==='tutoring'?'tutoring':'class',lockedJoin=Boolean(draft.lockedJoin);
 const chosenClass=activeClasses.find(c=>c.id===draft.classId)||activeClasses[0];
 const initialDate=/^\d{4}-\d{2}-\d{2}$/.test(draft.date||'')?draft.date:(month===monthOf(today)?today:month+'-01');
 tutoringDraftMemory={...draft,tab,classId:chosenClass.id,date:initialDate};
 const tabBar=lockedJoin?'':`<div class="tabs session-type-tabs" role="tablist"><button type="button" class="tab ${tab==='class'?'active':''}" data-action="session-new-tab" data-value="class" role="tab" aria-selected="${tab==='class'}">Buổi học của lớp</button><button type="button" class="tab ${tab==='tutoring'?'active':''}" data-action="session-new-tab" data-value="tutoring" role="tab" aria-selected="${tab==='tutoring'}">Buổi phụ đạo lẻ</button></div>`;
 const weeklyShortcut=lockedJoin?'':`<p class="form-switch-hint">Cần lặp lại hàng tuần? <button type="button" class="link-btn" data-action="weekly-new">Tạo lớp phụ đạo cố định</button></p>`;
 if(tab==='tutoring'){
  const hasStudents=state.students.some(st=>st.active!==false);
  const body=hasStudents?tutoringFieldsMarkup({...draft,cadence:'once',classId:chosenClass.id,date:initialDate},'once'):`${empty('Chưa có học sinh','Thêm học sinh đang học trước khi tạo buổi phụ đạo.',btn(icon('plus')+' Thêm học sinh','student-new','primary'))}`;
  return openPanel(lockedJoin?'Thêm học sinh học ghép / phụ đạo':'Thêm buổi học',lockedJoin?'Thêm học sinh lớp khác vào ca học này với đơn giá phụ đạo.':'Thêm một buổi lẻ cho cả lớp hoặc buổi phụ đạo / kèm riêng.',`${tabBar}${body}${weeklyShortcut}`,'',true);
 }
 openPanel('Thêm buổi học','Thêm một buổi lẻ cho cả lớp hoặc buổi phụ đạo / kèm riêng.',`${tabBar}<form id="session-new-form"><label class="field"><span>Lớp học</span><select name="classId">${activeClasses.map(c=>`<option value="${esc(c.id)}" ${c.id===chosenClass.id?'selected':''}>${esc(c.name)}</option>`).join('')}</select></label>${field('Ngày học','date',initialDate,'date','required')}<div class="form-grid">${field('Bắt đầu','start',draft.start||'17:30','time','required')}${field('Kết thúc','end',draft.end||'19:30','time','required')}</div>${field('Nội dung dự kiến','topic',draft.topic||'','text','maxlength="500"')}<p class="notice">Bổ sung một buổi lẻ ngoài lịch định kỳ cho toàn bộ học sinh của lớp.</p><button class="btn primary" type="submit">Thêm buổi học</button></form>${weeklyShortcut}`,'',true);
}
function singleStudentAbsentModal(s,student){
 return `<div class="modal-backdrop"><div class="modal-scrim" data-action="session-absent-dismiss" data-id="${esc(s.id)}" aria-hidden="true"></div><section class="modal" role="alertdialog" aria-modal="true" aria-label="Học sinh nghỉ buổi học này" tabindex="-1"><div class="modal-head"><div><h3>Học sinh nghỉ buổi học này</h3><p>${esc(sessionLabel(state,s))} · ${dateText(s.date)} · ${s.start}–${s.end}</p></div><button class="icon-btn" data-action="session-absent-dismiss" data-id="${esc(s.id)}" aria-label="Đóng">${icon('close')}</button></div><div class="modal-body"><p><strong>${esc(student?.name||'Học sinh')}</strong> là học sinh duy nhất của buổi này và đã được điểm danh nghỉ, nên không thể lưu trạng thái <strong>Đã dạy</strong>.</p><p>Bạn có muốn đổi lịch sang hôm khác hoặc hủy luôn buổi học này không?</p></div><div class="modal-actions">${btn('Đổi lịch buổi học','session-absent-reschedule','primary',`data-id="${esc(s.id)}"`)}${btn('Hủy luôn buổi học','session-absent-cancel','danger',`data-id="${esc(s.id)}"`)}${btn('Để sau','session-absent-dismiss','ghost',`data-id="${esc(s.id)}"`)}</div></section></div>`;
}
function openSession(id,opts={}){
 const s=session(id);if(!s)return;
 const sameSession=activeSession===id&&Boolean($('#overlay')?.firstElementChild);
 let topicVal=s.topic, homeworkVal=s.homework;
 if(sameSession&&opts.preserveDraft!==false){
  const form=$('#overlay').querySelector('#session-notes-form');
  if(form&&form.dataset.id===id){
   const t=form.querySelector('[name="topic"]'), h=form.querySelector('[name="homework"]');
   if(t)topicVal=t.value;
   if(h)homeworkVal=h.value;
  }
 }
 const c=cls(s.classId),roster=rosterForSession(state,s),present=roster.filter(st=>s.attendance[st.id]?.status==='present').length,hwTrack=trackHomework();
 const singleAbsent=s.status!=='cancelled'&&isSingleStudentAbsent(state,s);
 const modalHtml=opts.absentPrompt&&singleAbsent?singleStudentAbsentModal(s,roster[0]):'';
 openPanel(esc(sessionLabel(state,s)),`${dateText(s.date,{weekday:'long',day:'2-digit',month:'2-digit',year:'numeric'})} · ${s.start} – ${s.end}`,`<div class="detail-grid"><div>${tag(s.status==='cancelled'?'Đã hủy':s.status==='completed'?'Đã dạy':'Theo lịch',s.status==='cancelled'?'red':s.status==='completed'?'green':'teal')}${sessionIsSupplementary(s)?tag(s.planId?'Phụ đạo cố định':'Buổi phụ đạo','blue'):''}${s.date!==s.originalDate?tag('Đổi từ '+dateText(s.originalDate),'orange'):''}</div><div class="actions">${btn('Đổi lịch','session-reschedule','secondary small',`data-id="${esc(s.id)}"`)}${s.status==='cancelled'?btn('Khôi phục buổi','session-restore','secondary small',`data-id="${esc(s.id)}"`):btn('Hủy buổi','session-cancel','ghost small',`data-id="${esc(s.id)}"`)}</div></div>${s.status==='cancelled'?'<div class="notice">Buổi đã hủy không tính học phí. Khôi phục để điểm danh lại.</div>':''}<div class="section-head"><h3>Điểm danh <span class="muted">${present}/${roster.length} có mặt</span></h3>${s.status!=='cancelled'?btn(icon('check')+' Tất cả có mặt','attendance-all','tinted small',`data-id="${esc(s.id)}"`):''}</div>${s.status!=='cancelled'?`<div class="supplementary-actions">${btn(icon('plus')+(sessionIsSupplementary(s)?' Thêm học sinh phụ đạo':' Thêm học sinh học ghép / phụ đạo'),'supplementary-add','tinted small',`data-id="${esc(s.id)}"`)}</div>`:''}<div class="roster-list">${roster.map(st=>{const a=s.attendance[st.id]||{status:'pending'},mk=s.makeups.find(m=>m.studentId===st.id),extra=(s.extras||[]).find(x=>x.studentId===st.id);return `<div class="roster-row"><div class="name-cell"><span class="avatar">${esc(initial(st.name))}</span><div><strong>${esc(st.name)}</strong><small>${mk?'Học bù · '+esc(cls(st.classId)?.name):extra?(extra.title?esc(extra.title)+' · ':extra.planId?'Phụ đạo cố định · ':'Phụ đạo · ')+money(a.rate??extra.rate)+' / buổi':esc(st.parentName||'Học sinh của lớp')}</small></div></div><div class="attendance-controls">${[['present','Có mặt'],['absent','Nghỉ'],['pending','Chưa rõ']].map(([v,t])=>`<button class="attendance-btn ${a.status===v?'active '+v:''}" data-action="attendance" data-session="${esc(s.id)}" data-student="${esc(st.id)}" data-value="${v}" ${s.status==='cancelled'?'disabled':''}>${t}</button>`).join('')}</div>${mk?btn('Bỏ lịch bù','makeup-remove','ghost small',`data-session="${esc(s.id)}" data-student="${esc(st.id)}"`):''}${extra?btn('Bỏ khỏi ca phụ đạo','supplementary-remove','ghost small',`data-session="${esc(s.id)}" data-student="${esc(st.id)}"`):''}${a.status==='absent'&&!mk&&!extra&&!sessionIsSupplementary(s)?btn('Xếp học bù','makeup-open','ghost small',`data-session="${esc(s.id)}" data-student="${esc(st.id)}"`):''}</div>`}).join('')||empty('Chưa có học sinh','Thêm học sinh vào buổi phụ đạo hoặc thêm học sinh của lớp.')}</div><form id="session-notes-form" data-id="${esc(s.id)}" class="notes-form"><h3>Nội dung & bài tập</h3><label class="field"><span>Hôm nay học gì?</span><textarea name="topic" rows="3" maxlength="3000" placeholder="Nội dung bài học, lưu ý cho buổi sau…">${esc(topicVal)}</textarea></label>${hwTrack?`<label class="check-label"><input type="checkbox" name="homeworkAssigned" data-session-hw-assigned="${esc(s.id)}" ${s.homeworkAssigned?'checked':''}> Đã giao bài tập cho buổi này</label>`:''}<label class="field"><span>Bài tập đã giao</span><textarea name="homework" rows="2" maxlength="3000" placeholder="Bài tập và hạn nộp…">${esc(homeworkVal)}</textarea></label><label class="check-label"><input type="checkbox" name="completed" data-session-complete="${esc(s.id)}" ${s.status==='completed'?'checked':''} ${s.status==='cancelled'?'disabled':''}> Đánh dấu đã dạy xong buổi học</label>${singleAbsent?'<p class="rate-hint single-absent-hint">Học sinh duy nhất của buổi đã nghỉ — hãy đổi lịch hoặc hủy buổi thay vì đánh dấu Đã dạy.</p>':''}<button class="btn primary" type="submit">Lưu nội dung buổi học</button></form>${hwTrack&&s.homeworkAssigned?`<h3 class="mt-24">Theo dõi bài tập từng học sinh</h3><div class="homework-list">${roster.map(st=>{let a=s.attendance[st.id]||{};return `<div class="homework-row"><strong>${esc(st.name)}</strong><div class="homework-controls"><label><input type="checkbox" data-homework="submitted" data-session="${esc(s.id)}" data-student="${esc(st.id)}" ${a.submitted?'checked':''}> Đã nộp bài</label><label><input type="checkbox" data-homework="reviewed" data-session="${esc(s.id)}" data-student="${esc(st.id)}" ${a.reviewed?'checked':''}> Đã gửi nhận xét</label></div></div>`}).join('')}</div>`:''}`,'',true,{preserveScroll:sameSession,modal:modalHtml});activeSession=id;activeModalSession=modalHtml?id:null;
}
function supplementaryAddForm(id){
 const s=session(id),candidates=state.students.filter(st=>st.active!==false&&!rosterForSession(state,s).some(x=>x.id===st.id));
 if(!candidates.length)return toast('Tất cả học sinh đang học đều đã có trong danh sách ca này.');
 openPanel('Thêm học sinh phụ đạo / học ghép',esc(sessionLabel(state,s))+' · '+dateText(s.date)+' · '+s.start,`<form id="supplementary-add-form" data-id="${esc(id)}"><div class="picker-heading"><strong>Chọn học sinh học thêm ca này</strong></div>${studentPicker(candidates,{rates:true})}<p class="notice">Học sinh được thêm riêng vào ca này, giữ nguyên lớp chính. Phí phụ đạo chỉ tính khi điểm danh có mặt.</p><button class="btn primary" type="submit">Thêm học sinh đã chọn</button></form>`,'',true);
}

function rescheduleForm(id,opts={}){const s=session(id);const resetAbsent=Boolean(opts.resetAbsent);openPanel('Đổi lịch một buổi học',esc(sessionLabel(state,s))+' · '+dateText(s.date),`<form id="reschedule-form" data-id="${esc(id)}" ${resetAbsent?'data-reset-absent="1"':''}>${field('Ngày học mới','date',s.date,'date','required')}<div class="form-grid">${field('Bắt đầu','start',s.start,'time','required')}${field('Kết thúc','end',s.end,'time','required')}</div><p class="notice">${resetAbsent?'Điểm danh nghỉ của buổi cũ sẽ được đặt lại về Chưa rõ cho lịch học mới. ':'Giữ nguyên nội dung, điểm danh và học sinh. '}Nếu chuyển sang tháng khác, học phí theo buổi sẽ được tính theo ngày học mới. Các phiếu đã lập cần được kiểm tra lại.</p><button class="btn primary" type="submit">Lưu lịch mới</button></form>`);}
function makeupForm(sourceId,studentId){const source=session(sourceId),st=stu(studentId);const existing=state.sessions.find(s=>s.makeups.some(m=>m.sourceSessionId===sourceId&&m.studentId===studentId));const targets=state.sessions.filter(s=>s.id!==sourceId&&!sessionIsSupplementary(s)&&s.status==='scheduled'&&s.date>=source.date&&!rosterForSession(state,s).some(x=>x.id===studentId)).sort((a,b)=>(a.date+a.start).localeCompare(b.date+b.start));openPanel('Sắp xếp học bù',esc(st.name)+' · nghỉ ngày '+dateText(source.date),existing?`<div class="notice">Đã xếp học bù tại ${esc(sessionLabel(state,existing))} ngày ${dateText(existing.date)} · ${existing.start}.</div>${btn('Mở buổi học bù','session-open','primary',`data-id="${existing.id}"`)}`:`<form id="makeup-form" data-source="${sourceId}" data-student="${studentId}"><label class="field"><span>Chọn ca học bù</span><select name="target" required>${targets.length?targets.map(s=>`<option value="${s.id}">${esc(sessionLabel(state,s))} · ${dateText(s.date)} · ${s.start}–${s.end}</option>`).join(''):'<option value="">Chưa có ca phù hợp</option>'}</select></label><p class="notice">Buổi nghỉ giữ trạng thái nghỉ và không tính phí. Buổi bù chỉ tính khi học sinh được điểm danh có mặt, theo đơn giá riêng của học sinh.</p>${targets.length?'<button class="btn primary" type="submit">Xếp học bù</button>':btn('Mở lịch để thêm ca','go-calendar','primary')}</form>`);}
function invoiceText(i){const s=stu(i.studentId),totals=invoiceTotals(i);return `Kính gửi phụ huynh học sinh ${s?.name||''},\nHọc phí và khoản thu tháng ${Number(i.month.slice(5))}/${i.month.slice(0,4)}:\n${i.lines.map(l=>`- ${l.date?dateText(l.date)+': ':''}${l.kind==='charge'?'Khoản thu: ':''}${l.label}: ${money(l.amount)}`).join('\n')}\nTiền học (gồm phụ đạo): ${money(totals.tuition)}\nKhoản thu thêm: ${money(totals.charges)}${totals.adjustments?'\nĐiều chỉnh: '+money(totals.adjustments):''}\nTổng cần đóng: ${money(i.total)}\nĐã đóng: ${money(i.payments.reduce((a,p)=>a+p.amount,0))}\nCòn cần đóng: ${money(invoiceBalance(i))}\nCảm ơn phụ huynh đã đồng hành cùng lớp!`;}

function invoicePanel(studentId){
 const i=state.invoices.find(x=>x.studentId===studentId&&x.month===month);
 if(!i)return commit(s=>{createInvoice(s,studentId,month);},'Đã lập phiếu học phí.',()=>invoicePanel(studentId));
 const st=stu(studentId),changed=invoiceChanged(state,i),totals=invoiceTotals(i);
 openPanel('Phiếu học phí & khoản thu',esc(st?.name)+' · '+monthsTitle(),`<div class="payment-summary"><span>TỔNG CẦN ĐÓNG</span>${btn('Xem các buổi học trong tháng','student-open','secondary small',`data-id="${esc(studentId)}"`)}<strong>${money(i.total)}</strong><div class="invoice-breakdown"><div><span>Học phí (gồm phụ đạo)</span><strong>${money(totals.tuition)}</strong></div><div><span>Khoản thu thêm</span><strong>${money(totals.charges)}</strong></div>${totals.adjustments?`<div><span>Điều chỉnh</span><strong>${money(totals.adjustments)}</strong></div>`:''}</div><div>${i.notifiedAt?tag('Đã thông báo '+dateText(i.notifiedAt.slice(0,10)),'green'):tag('Chưa thông báo','orange')}${invoiceBalance(i)<=0?tag('Đã đóng đủ','green'):tag('Còn '+money(invoiceBalance(i)),'orange')}</div></div>${changed?'<div class="notice">Có buổi học mới hoặc điểm danh đã thay đổi. Bấm “Cập nhật từ điểm danh” để lấy lại học phí; các khoản thu thêm và tiền đã nhận được giữ nguyên.</div>':''}<div class="table-wrap"><table class="data-table"><thead><tr><th>Buổi học / khoản thu</th><th class="text-right">Số tiền</th><th></th></tr></thead><tbody>${i.lines.map(l=>`<tr><td>${esc(l.label)}<small class="muted">${l.kind==='charge'?'Khoản thu thêm':l.sessionId?'Buổi thực học':'Điều chỉnh'}${l.date?' · '+dateText(l.date,{day:'2-digit',month:'2-digit',year:'numeric'}):''}</small></td><td class="money text-right">${money(l.amount)}</td><td class="charge-line-controls">${l.kind==='charge'&&l.id?btn('Bỏ khoản thu','charge-remove','ghost small',`data-id="${esc(i.id)}" data-line="${esc(l.id)}"`):''}</td></tr>`).join('')}</tbody></table></div><div class="quick-actions">${btn(icon('plus')+' Thêm khoản thu cho học sinh','charge-new','tinted small',`data-id="${esc(studentId)}"`)}${btn('Cập nhật từ điểm danh','invoice-refresh','secondary small',`data-id="${esc(i.id)}"`)}${btn('Điều chỉnh / giảm trừ','invoice-adjust','ghost small',`data-id="${esc(i.id)}"`)}</div><h3>Thông báo cho phụ huynh</h3><textarea class="message-preview" id="fee-message" rows="7" readonly>${esc(invoiceText(i))}</textarea><div class="quick-actions">${btn(icon('copy')+' Sao chép thông báo','copy-notice','tinted',`data-id="${esc(i.id)}"`)}${!i.notifiedAt?btn(icon('check')+' Đánh dấu đã thông báo','invoice-notify','primary',`data-id="${esc(i.id)}"`):''}</div><p class="muted small-text">Sao chép không tự gửi. Sau khi gửi qua Zalo/SMS, bấm đánh dấu đã thông báo.</p><h3 class="mt-24">Lịch sử đóng học phí / khoản thu</h3>${i.payments.length?i.payments.map(p=>`<div class="payment-line"><div><strong>${money(p.amount)}</strong><small>${dateText(p.date)} · ${esc(p.note||'Đã nhận tiền')}</small></div>${btn('Hoàn tác','payment-remove','ghost small',`data-id="${esc(i.id)}" data-payment="${esc(p.id)}"`)}</div>`).join(''):'<p class="muted">Chưa ghi nhận khoản đóng nào.</p>'}${invoiceBalance(i)>0?`<form id="payment-form" data-id="${esc(i.id)}"><div class="form-grid">${field('Số tiền nhận (đ)','amount',invoiceBalance(i),'number',`required min="1" max="${invoiceBalance(i)}" step="1"`)}${field('Ngày nhận','date',today,'date','required')}</div>${field('Ghi chú','note','','text','maxlength="500" placeholder="Chuyển khoản / tiền mặt…"')}<button class="btn primary" type="submit">${icon('wallet')} Ghi nhận đã đóng</button></form>`:''}`,'',true);
}

function confirmPanel(title,text,action){openPanel(title,'Vui lòng kiểm tra trước khi tiếp tục.',`<p>${text}</p><div class="quick-actions">${btn('Quay lại','close')}${btn('Xác nhận',action,'primary')}</div>`);}
function download(name,content,type){const u=URL.createObjectURL(new Blob([content],{type}));let a=document.createElement('a');a.href=u;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(u),1000);}
function csv(){const quote=v=>'"'+String(v??'').replace(/"/g,'""').replace(/^[=+@-]/,"'")+'"';const rows=[['Tháng','Học sinh','Lớp','Số buổi','Học phí gồm phụ đạo','Khoản thu thêm','Điều chỉnh','Tổng cần đóng','Đã đóng','Còn thiếu','Đã thông báo']];state.invoices.filter(i=>i.month===month).forEach(i=>{let s=stu(i.studentId),t=invoiceTotals(i);rows.push([month,s?.name,cls(s?.classId)?.name,i.lines.filter(l=>l.sessionId).length,t.tuition,t.charges,t.adjustments,i.total,i.payments.reduce((n,p)=>n+p.amount,0),invoiceBalance(i),i.notifiedAt?'Có':'Chưa']);});download('hoc-phi-'+month+'.csv','\uFEFF'+rows.map(r=>r.map(quote).join(',')).join('\r\n'),'text/csv;charset=utf-8');}

function moveMonth(n){const d=new Date(month+'-15T12:00:00+07:00');d.setMonth(d.getMonth()+n);month=new Intl.DateTimeFormat('en-CA',{year:'numeric',month:'2-digit',timeZone:'Asia/Ho_Chi_Minh'}).format(d).slice(0,7);render();}
function go(v){view=v;location.hash=v;classFilter='';filter='';closePanel();render();if(v==='settings'){loadPushStatus();loadAccountInfo();}window.scrollTo(0,0);}

let confirmAction=null;
document.addEventListener('click',async e=>{
 const nav=e.target.closest('[data-view]');if(nav)return go(nav.dataset.view);
 const el=e.target.closest('[data-action]');if(!el||authBusy)return;const {action,id,student:studentId,session:sessionId,value}=el.dataset;
 if(action==='reload')return location.reload();
 if(action==='close')return closePanel();
 if(action==='menu'){const open=$('.sidebar')?.classList.toggle('open');$('.sidebar-backdrop')?.classList.toggle('open',Boolean(open));return;}
 if(action==='menu-close')return closeSidebar();
 if(action==='month-prev'||action==='month-next')return moveMonth(action==='month-prev'?-1:1);
 if(action==='go-calendar')return go('calendar');
 if(action==='calendar-day'){if(/^\d{4}-\d{2}-\d{2}$/.test(value)&&value.startsWith(month)){calendarSelectedDate=value;render();if(isMobileSheet())openDaySheet(value);}return;}
 if(action==='day-sheet-shift'){const base=activeDaySheet||calendarSelectedDate||today,delta=Number(value)||0;if(!delta)return;const next=shiftDate(base,delta);calendarSelectedDate=next;month=monthOf(next);render();openDaySheet(next);return;}
 if(action==='calendar-month'||action==='calendar-list'){calendarMode=action.slice(9);return render();}
 if(action==='archive-tab'){if(el.dataset.kind==='classes')classesArchived=value==='archived';else studentsArchived=value==='archived';return render();}
 if(action==='entity-delete'){
  const kind=el.dataset.kind,info=deletionInfo(state,kind,id),name=info.record.name||info.record.title;
  const text=info.mode==='delete'?`“${esc(name)}” chưa có dữ liệu liên quan và sẽ được xóa hẳn.`:`“${esc(name)}” có ${info.references} bản ghi liên quan nên sẽ chuyển vào Đã lưu trữ. Giữ nguyên lịch sử điểm danh, phiếu học phí, thông báo và tiền đã thu; vẫn xem được công nợ. Các buổi trống sau hôm nay sẽ ngừng. Buổi đã đổi lịch hoặc có ghi nhận được giữ lại để kiểm tra. Có thể khôi phục sau.`;
  confirmAction=()=>commit(s=>{deleteEntity(s,kind,id,today);},info.mode==='delete'?'Đã xóa dữ liệu chưa sử dụng.':'Đã lưu trữ và giữ nguyên lịch sử.',closePanel);
  return confirmPanel(info.mode==='delete'?'Xóa hẳn dữ liệu?':'Lưu trữ để giữ lịch sử?',text,'confirm-custom');
 }
 if(action==='entity-restore')return commit(s=>{restoreEntity(s,el.dataset.kind,id,today);},'Đã khôi phục. Các buổi trống tương lai được mở lại.',closePanel);
 if(action==='class-new'||action==='class-edit')return classForm(id);
 if(action==='class-students'){studentsArchived=false;view='students';classFilter=id;location.hash='students';return render();}
 if(action==='student-open')return studentPanel(id);
 if(action==='student-session-filter')return studentPanel(id,value);
 if(action==='student-month-prev'||action==='student-month-next'){moveMonth(action==='student-month-prev'?-1:1);return studentPanel(id);}
 if(action==='tutoring-new'){tutoringDraftMemory={};return sessionNew({tab:'tutoring'});}
 if(action==='student-new'||action==='student-edit')return studentForm(id);
 if(action==='weekly-new'){tutoringDraftMemory={};return weeklyPlanForm();}
 if(action==='weekly-stop')return stopWeeklyPlanForm(id);
 if(action==='supplementary-add'){tutoringDraftMemory={};return sessionIsSupplementary(session(id))?supplementaryAddForm(id):sessionNew({tab:'tutoring',mode:'join',target:id,lockedJoin:true});}
 if(action==='supplementary-remove')return commit(s=>{removeSupplementaryStudent(s,sessionId,studentId);},'Đã bỏ học sinh khỏi ca phụ đạo.',()=>openSession(sessionId));
 if(action==='charge-new')return chargeForm(id);
 if(action==='charge-remove'){const i=state.invoices.find(x=>x.id===id),lineId=el.dataset.line;confirmAction=()=>commit(s=>{removeInvoiceCharge(s,id,lineId);},'Đã bỏ khoản thu. Cần gửi lại thông báo nếu tổng thay đổi.',()=>invoicePanel(i.studentId));return confirmPanel('Bỏ khoản thu này?','Khoản đã thu tiền chỉ có thể bỏ khi tổng còn lại không thấp hơn số đã nhận. Trạng thái thông báo sẽ được xóa để bạn báo lại.','confirm-custom');}
 if(action==='session-new'){tutoringDraftMemory={};return sessionNew(el.dataset.date||{});}
 if(action==='session-new-tab'){const form=tutoringDraftMemory.tab==='tutoring'?$('#tutoring-form'):$('#session-new-form');const draft=readTutoringDraft(form);return sessionNew({...draft,tab:value==='tutoring'?'tutoring':'class'});}
 if(action==='session-open')return openSession(id);
 if(action==='session-reschedule')return rescheduleForm(id);
 if(action==='session-pending'){const s=state.sessions.filter(x=>x.date.startsWith(month)&&x.date<=today&&x.status!=='cancelled'&&(x.status!=='completed'||rosterForSession(state,x).some(st=>!x.attendance[st.id]||x.attendance[st.id].status==='pending'))).sort((a,b)=>(b.date+b.start).localeCompare(a.date+a.start))[0];return s?openSession(s.id):toast('Tất cả buổi học đến hôm nay đều đã hoàn tất điểm danh.');}
 if(action==='homework-pending'){const s=state.sessions.find(s=>s.homeworkAssigned&&Object.values(s.attendance).some(a=>a.status==='present'&&(!a.submitted||!a.reviewed)));return s?openSession(s.id):toast('Không còn buổi nào cần theo dõi bài tập.');}
 if(action==='generate-month'){const pending=pendingMonthlySchedule(state,month);if(!pending.total)return toast('Lịch tháng này đã đầy đủ theo thời khóa biểu cố định.');const msg=pending.sessions?'Đã tạo thêm '+pending.sessions+' buổi học trong tháng.':'Đã bổ sung '+pending.joins+' lượt học ghép cố định trong tháng.';return commit(s=>{generateSessions(s,month);},msg);}
 if(action==='attendance'){const cur=session(sessionId);if(cur?.attendance?.[studentId]?.status===value)return;const willRevert=value==='absent'&&cur?.status==='completed'&&rosterForSession(state,cur).length===1;return commit(s=>{setAttendance(s,sessionId,studentId,value);},willRevert?'Đã điểm danh nghỉ và bỏ trạng thái Đã dạy.':'Đã lưu điểm danh.',()=>openSession(sessionId,{absentPrompt:value==='absent'&&isSingleStudentAbsent(state,sessionId)}));}
 if(action==='session-absent-dismiss')return openSession(id);
 if(action==='session-absent-reschedule')return rescheduleForm(id,{resetAbsent:true});
 if(action==='session-absent-cancel'){const s=session(id);if(!s)return;if(Object.values(s.attendance).some(a=>a.status==='present'))return toast('Buổi đã có học sinh có mặt. Hãy kiểm tra và sửa điểm danh trước khi hủy.');return commit(s=>{const x=s.sessions.find(z=>z.id===id);x.status='cancelled';delete x.archivedCancelBy;},'Đã hủy buổi học.',()=>openSession(id));}
 if(action==='attendance-all')return commit(s=>{let x=s.sessions.find(z=>z.id===id);rosterForSession(s,x).filter(st=>!s.sessions.some(t=>t.makeups.some(m=>m.sourceSessionId===id&&m.studentId===st.id))).forEach(st=>setAttendance(s,id,st.id,'present'));},'Đã điểm danh cả lớp.',()=>openSession(id));
 if(action==='makeup-remove'){return commit(s=>{removeMakeup(s,sessionId,studentId);},'Đã bỏ lịch bù. Có thể xếp lại từ buổi nghỉ.',()=>openSession(sessionId));}
 if(action==='makeup-open')return makeupForm(sessionId,studentId);
 if(action==='session-cancel'){const s=session(id);if(Object.values(s.attendance).some(a=>a.status==='present'))return toast('Buổi đã có học sinh có mặt. Hãy kiểm tra và sửa điểm danh trước khi hủy.');confirmAction=()=>commit(s=>{const x=s.sessions.find(z=>z.id===id);x.status='cancelled';delete x.archivedCancelBy;},'Đã hủy buổi học.',()=>openSession(id));return confirmPanel('Hủy buổi học?','Buổi này không tính học phí. Bạn có thể khôi phục trong lịch.','confirm-custom');}
 if(action==='session-restore')return commit(s=>{const x=s.sessions.find(z=>z.id===id);x.status='scheduled';delete x.archivedCancelBy;},'Đã khôi phục buổi học.',()=>openSession(id));
 if(action==='tuition-filter'){tuitionFilter=id;return render();}
 if(action==='export-csv')return csv();
 if(action==='invoice-open')return invoicePanel(id);
 if(action==='invoices-create'){const pending=state.sessions.filter(s=>s.date.startsWith(month)&&s.status!=='cancelled').reduce((n,s)=>n+rosterForSession(state,s).filter(st=>!s.attendance[st.id]||s.attendance[st.id].status==='pending').length,0);confirmAction=()=>commit(s=>{s.students.filter(st=>st.active!==false||s.sessions.some(x=>x.date.startsWith(month)&&x.attendance[st.id]?.status==='present')).forEach(st=>createInvoice(s,st.id,month));},'Đã lập các phiếu học phí.',closePanel);return confirmPanel('Lập phiếu '+monthsTitle().toLowerCase()+'?',`Chỉ các buổi đã điểm danh có mặt được tính phí.${pending?` Còn ${pending} lượt điểm danh chưa rõ trong tháng (bao gồm các buổi sắp tới); các lượt này chưa tính tiền.`:''} Phiếu đã thông báo hoặc đã thu tiền được giữ nguyên.`,'confirm-custom');}
 if(action==='invoice-refresh'){let i=state.invoices.find(x=>x.id===id);confirmAction=()=>commit(s=>{reviseInvoice(s,id);},'Đã cập nhật phiếu. Hãy gửi lại thông báo nếu số tiền thay đổi.',()=>invoicePanel(i.studentId));return confirmPanel('Cập nhật lại phiếu học phí?','Lấy lại số buổi từ điểm danh, giữ các khoản điều chỉnh và tiền đã thu. Trạng thái thông báo được xóa để bạn gửi lại số tiền chính xác.','confirm-custom');}
 if(action==='invoice-notify'){let i=state.invoices.find(x=>x.id===id);return commit(s=>{s.invoices.find(x=>x.id===id).notifiedAt=new Date().toISOString();},'Đã ghi nhận thông báo học phí.',()=>invoicePanel(i.studentId));}
 if(action==='copy-notice'){try{await navigator.clipboard.writeText(invoiceText(state.invoices.find(x=>x.id===id)));toast('Đã sao chép. Bạn có thể dán vào Zalo hoặc tin nhắn.');}catch{$('#fee-message').select();toast('Hãy sao chép nội dung đã được chọn.');}return;}
 if(action==='invoice-adjust'){let i=state.invoices.find(x=>x.id===id);return openPanel('Điều chỉnh học phí',esc(stu(i.studentId)?.name)+' · '+monthsTitle(),`<form id="adjust-form" data-id="${id}">${field('Nội dung điều chỉnh','label','','text','required maxlength="300" placeholder="Ví dụ: Giảm phí tháng này"')}${field('Số tiền điều chỉnh (đ)','amount',0,'number','required step="1" min="-100000000" max="100000000"')}<p class="muted">Dùng số âm để giảm học phí, số dương để thu thêm. Tổng sau điều chỉnh không được nhỏ hơn số tiền đã thu.</p><button class="btn primary" type="submit">Lưu điều chỉnh</button></form>`);}
 if(action==='payment-remove'){let i=state.invoices.find(x=>x.id===id);confirmAction=()=>commit(s=>{s.invoices.find(x=>x.id===id).payments=s.invoices.find(x=>x.id===id).payments.filter(p=>p.id!==el.dataset.payment);},'Đã hoàn tác khoản thu.',()=>invoicePanel(i.studentId));return confirmPanel('Hoàn tác khoản thu?','Chỉ sử dụng khi đã ghi nhầm. Số tiền sẽ được đưa trở lại khoản còn phải thu.','confirm-custom');}
 if(action==='demo-reset'&&demoAccount){if(writeBlockedUntil*1000>Date.now())return toast(writeNotice);confirmAction=async()=>{if(flushPromise)await flushPromise;authBusy=true;saving=true;try{const res=await fetch('/api/demo/reset',{method:'POST',headers:{'Content-Type':'application/json','X-Workspace-Key':workspaceKey},body:'{}'});const data=await res.json();if(!res.ok)throw new Error(data.error||'Chưa khôi phục được dữ liệu mẫu.');state=data.state;persistedState=state;revision=data.revision;changeSeq=savedSeq;classFilter='';filter='';activeSession=null;month=monthOf(today);authBusy=false;saving=false;closePanel();render();toast('Đã khôi phục dữ liệu mẫu cho phiên của bạn.');}catch(error){toast(error.message);}finally{authBusy=false;saving=false;}};return confirmPanel('Khôi phục dữ liệu mẫu?','Các thao tác bạn vừa thử sẽ bị xóa. Sổ mẫu được tạo lại riêng cho phiên này.','confirm-custom');}
 if(action==='start-real'){confirmAction=async()=>{demo=false;const old=state,oldPersisted=persistedState;state=emptyState();persistedState=emptyState();const ok=await commit(()=>{},'Sổ lớp đã sẵn sàng.',closePanel);if(!ok){demo=true;state=old;persistedState=oldPersisted;render();}};return confirmPanel('Bắt đầu sổ lớp của nhà mình?','Dữ liệu minh họa sẽ được bỏ đi. Sổ lớp thật bắt đầu trống để bạn nhập lớp và học sinh.','confirm-custom');}
 if(action==='confirm-custom')return confirmAction?.();
 if(action==='backup')return download('hofuda-'+today+'.json',JSON.stringify({app:'hofuda',version:1,state},null,2),'application/json');
 if(action==='push-enable')return enablePushReminder();
 if(action==='push-save')return savePushReminder();
 if(action==='push-test')return testPushReminder();
 if(action==='push-disable')return disablePushReminder();
 if(action==='reminder-ics')return downloadReminderIcs(pushState.remindTime);
 if(action==='security-questions-open')return securityQuestionsForm();
 if(action==='email-edit-open')return emailEditForm();
 if(action==='pwa-install'&&deferredInstallPrompt){const prompt=deferredInstallPrompt;deferredInstallPrompt=null;render();try{await prompt.prompt();const choice=await prompt.userChoice;if(choice?.outcome==='accepted')toast('Đang cài ứng dụng Hofuda lên thiết bị…');}catch{}return;}
 if(action==='import')return $('#import-file').click();
});
document.addEventListener('change',async e=>{const el=e.target;if(el.name==='studentIds'){const wrap=el.closest?.('.student-picker-wrap');const countEl=wrap?.querySelector?.('[data-picker-count]');if(countEl){const boxes=[...wrap.querySelectorAll('input[name="studentIds"]')];countEl.textContent=`Đã chọn ${boxes.filter(x=>x.checked).length}/${boxes.length}`;}return;}if(el.id==='toggle-track-homework'){return commit(s=>{s.settings={...s.settings,trackStudentHomework:el.checked};},el.checked?'Đã bật theo dõi bài tập từng học sinh.':'Đã ẩn theo dõi bài tập từng học sinh.');}if(el.dataset?.sessionComplete){const sid=el.dataset.sessionComplete;if(el.checked&&isSingleStudentAbsent(state,sid)){el.checked=false;return openSession(sid,{absentPrompt:true});}return commit(s=>{setSessionCompleted(s,sid,el.checked);},el.checked?'Đã đánh dấu đã dạy xong.':'Đã bỏ đánh dấu đã dạy.',()=>openSession(sid));}if(el.dataset?.sessionHwAssigned){const sid=el.dataset.sessionHwAssigned;return commit(s=>{const x=s.sessions.find(z=>z.id===sid);if(x)x.homeworkAssigned=el.checked;},el.checked?'Đã bật giao bài tập cho buổi này.':'Đã tắt giao bài tập cho buổi này.',()=>openSession(sid));}if(el.id==='remind-time'){pushState.remindTime=el.value;return render();}if(el.id==='remind-pending'){pushState.onlyWhenPending=el.checked;return;}if(el.id==='remind-daily'){pushState.dailyReminder=el.checked;return render();}if(el.id==='remind-class'){pushState.classReminder=el.checked;return render();}if(el.id==='remind-class-lead'){pushState.classLeadMinutes=Number(el.value)||30;return;}if(el.id==='remind-tuition'){pushState.tuitionReminder=el.checked;return render();}if(el.id==='remind-tuition-day'){pushState.tuitionDay=Number(el.value)||28;return;}if(el.dataset?.scheduleDay){for(const input of el.closest('.weekday-slot').querySelectorAll('input[type=time]')){input.disabled=!el.checked;input.required=el.checked;}return;}if(['tutoring-mode','tutoring-class','tutoring-target'].includes(el.id)){const draft=readTutoringDraft($('#tutoring-form'));draft[{'tutoring-mode':'mode','tutoring-class':'classId','tutoring-target':'target'}[el.id]]=el.value;return draft.cadence==='weekly'?weeklyPlanForm(draft):sessionNew({...draft,tab:'tutoring'});}if(el.id==='class-filter'){classFilter=el.value;return render();}if(el.id==='student-class'){let input=$('[name="rate"]',$('#student-form'));if(!$('#student-form').dataset.id)input.value=cls(el.value).rate;return;}if(el.dataset.homework){let {session:si,student:st,homework:key}=el.dataset;return commit(s=>{let x=s.sessions.find(z=>z.id===si);x.attendance[st]??={status:'pending',rate:stu(st).rate,submitted:false,reviewed:false,note:''};x.attendance[st][key]=el.checked;},'Đã lưu tình trạng bài tập.',()=>openSession(si));}if(el.id==='import-file'&&el.files[0]){try{const raw=JSON.parse(await el.files[0].text());const imported=raw.state||raw;const result=validateState(imported);if(result===false||(Array.isArray(result)&&result.length))throw new Error('invalid');confirmAction=()=>commit(s=>{Object.keys(s).forEach(k=>delete s[k]);Object.assign(s,imported);},'Đã nhập bản sao lưu.',closePanel);confirmPanel('Thay thế dữ liệu hiện tại?',`Bản sao có ${imported.classes.length} lớp và ${imported.students.length} học sinh. Nên tải bản sao lưu hiện tại trước khi nhập.`,'confirm-custom');}catch{toast('Không đọc được bản sao lưu hoặc cấu trúc không hợp lệ.');}}});
document.addEventListener('input',e=>{if(e.target.dataset?.pickerSearch!==undefined){const wrap=e.target.closest?.('.student-picker-wrap');if(!wrap)return;const tokens=searchFold(e.target.value).split(/\s+/).filter(Boolean);let visible=0;for(const row of wrap.querySelectorAll('.student-option')){const hay=row.dataset?.searchText||'';const match=!tokens.length||tokens.every(t=>hay.includes(t));row.hidden=!match;if(match)visible++;}const emptyEl=wrap.querySelector('.student-picker-empty');if(emptyEl)emptyEl.hidden=visible>0;return;}if(e.target.id==='student-search'){const start=e.target.selectionStart;filter=e.target.value;render();$('#student-search').focus();$('#student-search').setSelectionRange(start,start);}});
document.addEventListener('submit',async e=>{e.preventDefault();if(authBusy)return;const form=e.target,f=new FormData(form),id=form.dataset.id,val=n=>String(f.get(n)||'');
 if(form.id==='tutoring-form'){
  const ids=f.getAll('studentIds').map(String),cadence=val('cadence')==='weekly'?'weekly':'once',mode=val('mode')==='join'?'join':'private',title=val('title').trim();
  if(!title)return toast('Đặt tên cho lịch phụ đạo để dễ phân biệt.');
  if(!ids.length)return toast('Chọn ít nhất một học sinh tham gia phụ đạo.');
  const days=f.getAll('days').map(Number);
  if(cadence==='weekly'&&!days.length)return toast('Chọn ít nhất một thứ học hàng tuần.');
  if(mode==='private'&&cadence==='once'&&val('start')>=val('end'))return toast('Giờ kết thúc phải sau giờ bắt đầu.');
  if(cadence==='once'&&mode==='private'){const conflict=state.sessions.find(s=>s.status!=='cancelled'&&s.date===val('date')&&s.start<val('end')&&s.end>val('start'));if(conflict)return toast('Trùng giờ với '+sessionLabel(state,conflict)+'. Chọn ca khác.');}
  let savedId=val('target'),savedMonth=month;
  return commit(s=>{
   const participants=ids.map(studentId=>{const raw=f.get('rate_'+studentId),rate=Number(raw);if(raw==null||String(raw).trim()===''||!Number.isSafeInteger(rate)||rate<0||rate>10000000)throw new Error('Nhập đơn giá hợp lệ cho từng học sinh.');return {studentId,rate};});
   if(cadence==='weekly'){const plan=createSupplementaryPlan(s,{mode,classId:val('classId'),title,days,slots:mode==='private'?readSchedule(f):undefined,start:val('start'),end:val('end'),startDate:val('startDate'),endDate:val('endDate'),participants});savedMonth=monthOf(plan.startDate);generateSessions(s,savedMonth);}
   else if(mode==='private')savedId=createSupplementarySession(s,{classId:val('classId'),title,date:val('date'),start:val('start'),end:val('end'),topic:val('topic').trim(),participants}).id;
   else participants.forEach(p=>addSupplementaryStudent(s,savedId,p.studentId,p.rate,title));
  },'Đã lưu lịch phụ đạo “'+title+'”.',()=>{if(cadence==='weekly'){month=savedMonth;go('calendar');}else openSession(savedId);});
 }
 if(form.id==='weekly-stop-form')return commit(s=>{stopSupplementaryPlan(s,id,val('stopDate'));},'Đã ngừng lịch theo ngày chọn. Các buổi đã học hoặc đã đổi riêng được giữ nguyên.',closePanel);
 if(form.id==='supplementary-add-form'){
  const ids=f.getAll('studentIds').map(String);if(!ids.length)return toast('Chọn ít nhất một học sinh.');
  return commit(s=>{ids.forEach(studentId=>{const raw=f.get('rate_'+studentId),rate=Number(raw);if(raw==null||String(raw).trim()===''||!Number.isSafeInteger(rate)||rate<0||rate>10000000)throw new Error('Nhập đơn giá hợp lệ cho từng học sinh.');addSupplementaryStudent(s,id,studentId,rate);});},'Đã thêm học sinh vào ca phụ đạo.',()=>openSession(id));
 }
 if(form.id==='charge-form'){
  const ids=f.getAll('studentIds').map(String),amount=Number(f.get('amount'));
  if(!ids.length)return toast('Chọn ít nhất một học sinh cần thu khoản này.');
  if(!Number.isSafeInteger(amount)||amount<=0||amount>100000000)return toast('Nhập số tiền thu thêm lớn hơn 0.');
  return commit(s=>{[...new Set(ids)].forEach(studentId=>addInvoiceCharge(s,studentId,month,{label:val('label').trim(),amount,date:val('date')}));},'Đã thêm khoản thu. Cần gửi lại thông báo nếu tổng tiền thay đổi.',()=>{if(ids.length===1)invoicePanel(ids[0]);else go('tuition');});
 }
 if(form.id==='class-form'){
  const days=f.getAll('days').map(Number);let result;
  return commit(s=>{result=saveClass(s,id||null,{name:val('name'),subject:val('subject').trim(),days,slots:readSchedule(f),start:val('start'),end:val('end'),rate:Number(f.get('rate')),color:val('color'),startDate:val('startDate')||today,endDate:val('endDate')||null});if(!id)generateSessions(s,month);},'Đã lưu lớp học.',()=>{closePanel();if(result.removed||result.retained||result.updated)toast('Đã cập nhật '+result.updated+' buổi và bỏ '+result.removed+' buổi trống ngoài lịch mới. '+(result.retained?result.retained+' buổi có ghi nhận được giữ lại để kiểm tra.':''));});
 }
 if(form.id==='student-form'&&stu(id)?.archivedAt)return toast('Khôi phục học sinh trước khi sửa thông tin.');
 if(form.id==='student-form')return commit(s=>{const data={name:val('name').trim(),classId:id?stu(id).classId:val('classId'),parentName:val('parentName').trim(),phone:val('phone').trim(),joinedAt:val('joinedAt'),rate:Number(f.get('rate')),active:id?f.has('active'):true};if(!data.name)throw new Error('Nhập tên học sinh.');if(id)updateStudentEnrollment(s,id,data,today);else s.students.push({id:uid(),...data});},'Đã lưu học sinh.',closePanel);
 if(form.id==='session-new-form'||form.id==='reschedule-form'){if(val('start')>=val('end'))return toast('Giờ kết thúc phải sau giờ bắt đầu.');const cId=form.id==='reschedule-form'?session(id).classId:val('classId');const context=cls(cId),regular=form.id==='session-new-form'||!sessionIsSupplementary(session(id));if(regular&&((context?.startDate&&val('date')<context.startDate)||(context?.endDate&&val('date')>context.endDate)))return toast('Ngày học phải nằm trong thời gian hoạt động của lớp.');const overlap=state.sessions.find(s=>s.id!==id&&s.status!=='cancelled'&&s.date===val('date')&&s.start<val('end')&&s.end>val('start'));if(overlap)return toast('Trùng giờ với '+sessionLabel(state,overlap)+' ('+overlap.start+'–'+overlap.end+'). Chọn ca khác.');return commit(s=>{if(form.id==='reschedule-form'){const x=s.sessions.find(x=>x.id===id);Object.assign(x,{date:val('date'),start:val('start'),end:val('end')});delete x.archivedCancelBy;if(form.dataset.resetAbsent==='1'){for(const st of rosterForSession(s,x)){if(x.attendance?.[st.id]?.status==='absent'&&!s.sessions.some(t=>(t.makeups||[]).some(m=>m.sourceSessionId===x.id&&m.studentId===st.id)))setAttendance(s,x.id,st.id,'pending');}}}else s.sessions.push({id:uid(),classId:cId,originalDate:val('date'),date:val('date'),start:val('start'),end:val('end'),status:'scheduled',topic:val('topic'),homeworkAssigned:false,homework:'',attendance:{},makeups:[]});},'Đã lưu lịch học.',()=>id?openSession(id):closePanel());}
 if(form.id==='session-notes-form'){if(f.has('completed')&&session(id)?.status!=='cancelled'&&isSingleStudentAbsent(state,id))return openSession(id,{absentPrompt:true});return commit(s=>{const x=s.sessions.find(z=>z.id===id);x.topic=val('topic');if(trackHomework())x.homeworkAssigned=f.has('homeworkAssigned');x.homework=val('homework');if(x.status!=='cancelled')setSessionCompleted(s,id,f.has('completed'));},'Đã lưu nội dung buổi học.',()=>openSession(id,{preserveDraft:false}));}
 if(form.id==='makeup-form')return commit(s=>{addMakeup(s,form.dataset.source,form.dataset.student,val('target'));},'Đã xếp ca học bù.',()=>openSession(val('target')));
 if(form.id==='payment-form'){const i=state.invoices.find(x=>x.id===id),amount=Number(f.get('amount'));if(!Number.isSafeInteger(amount)||amount<=0||amount>invoiceBalance(i))return toast('Số tiền phải lớn hơn 0 và không vượt số còn thiếu.');return commit(s=>{s.invoices.find(x=>x.id===id).payments.push({id:uid(),amount,date:val('date'),note:val('note')});},'Đã ghi nhận khoản đóng học phí.',()=>invoicePanel(i.studentId));}
 if(form.id==='adjust-form'){const i=state.invoices.find(x=>x.id===id),amount=Number(f.get('amount'));if(!Number.isSafeInteger(amount)||amount===0)return toast('Nhập số tiền điều chỉnh khác 0.');if(i.total+amount<i.payments.reduce((n,p)=>n+p.amount,0))return toast('Tổng sau điều chỉnh không được nhỏ hơn số đã thu.');return commit(s=>{let x=s.invoices.find(z=>z.id===id);x.lines.push({sessionId:null,date:null,label:val('label').trim(),amount});x.total+=amount;if(x.notifiedAt||x.payments.length)x.tuitionLocked=true;x.notifiedAt=null;},'Đã lưu điều chỉnh.',()=>invoicePanel(i.studentId));}
 if(form.id==='security-questions-form'){
  const securityAnswers=[val('sq1').trim(),val('sq2').trim(),val('sq3').trim()];
  if(securityAnswers.some(a=>!a))return toast('Vui lòng trả lời đầy đủ cả 3 câu hỏi bí mật.');
  authBusy=true;saving=true;
  try{const currentProof=await deriveAuthProof(val('currentPassword'),accountEmail);const res=await fetch('/api/auth/recovery/questions',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({currentProof,securityAnswers})});const data=await res.json();if(!res.ok)throw new Error(data.error||'Chưa lưu được câu hỏi bí mật.');accountInfo={...accountInfo,loaded:true,hasSecurityQuestions:true,recoveryUpdatedAt:data.recoveryUpdatedAt||null};authBusy=false;saving=false;closePanel();render();toast('Đã lưu 3 câu hỏi bí mật.');}
  catch(error){authBusy=false;saving=false;toast(error.message);}
  return;
 }
 if(form.id==='email-edit-form'){
  authBusy=true;saving=true;
  try{const currentProof=await deriveAuthProof(val('currentPassword'),accountEmail);const res=await fetch('/api/auth/email',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:val('email').trim(),currentProof})});const data=await res.json();if(!res.ok)throw new Error(data.error||'Chưa cập nhật được email.');accountEmail=data.email||accountEmail;accountInfo={...accountInfo,loaded:true,email:data.email||''};authBusy=false;saving=false;closePanel();render();toast('Đã cập nhật email đăng nhập.');}
  catch(error){authBusy=false;saving=false;toast(error.message);}
  return;
 }
});
document.addEventListener('keydown',e=>{if(e.key==='Enter'&&e.target?.dataset?.pickerSearch!==undefined){e.preventDefault();return;}if(e.key==='Escape'){if(activeModalSession)return openSession(activeModalSession);closeSidebar();closePanel();}const dialog=$('.modal')||$('.drawer, .day-sheet');if(e.key==='Tab'&&dialog){const els=[...dialog.querySelectorAll('button:not([disabled]),input:not([disabled]),select,textarea,a[href]')].filter(x=>!x.hidden);if(!els.length)return;const first=els[0],last=els.at(-1);if(e.shiftKey&&[first,dialog].includes(document.activeElement)){e.preventDefault();last.focus();}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus();}}});
window.addEventListener('hashchange',()=>{const v=location.hash.slice(1);if(['overview','calendar','classes','students','tuition','settings'].includes(v)&&v!==view){view=v;closePanel();render();}});
async function init(){try{const data=await persistence.load();relational=data.storage==='relational';writeBlockedUntil=data.writeBlockedUntil||0;writeNotice=data.error||'Đã chạm hạn mức ghi miễn phí hôm nay. Lưu thay đổi mở lại lúc 07:00 ngày '+new Intl.DateTimeFormat('vi-VN',{timeZone:'Asia/Ho_Chi_Minh',day:'2-digit',month:'2-digit'}).format(new Date(writeBlockedUntil*1000))+'.';revision=data.revision||0;demoAccount=data.demoAccount===true;accountEmail=data.account?.email||data.account?.username||'';workspaceKey=data.workspaceKey||'';if(data.state){state=data.state;}else{state=demoState();demo=true;}persistedState=state;render();if(view==='settings'){loadPushStatus();loadAccountInfo();}}catch(e){failed=true;$('#app').innerHTML=`<div class="connection-error"><span class="brand-mark">${icon('book')}</span><h1>Chưa mở được sổ lớp</h1><p>${esc(e.message)}</p><p>Hãy kiểm tra kết nối và đăng nhập bằng tài khoản có quyền truy cập.</p><button class="btn primary" data-action="reload">Thử lại</button><a class="btn secondary" href="/signin-with-chatgpt?return_to=%2F" target="_top">Đăng nhập</a></div>`;}}
if(typeof window!=='undefined'&&typeof window.addEventListener==='function'){window.addEventListener('popstate',()=>{if(closingFromPop){closingFromPop=false;return;}if(panelOpen)closePanel(true);});window.addEventListener('beforeinstallprompt',e=>{e.preventDefault();deferredInstallPrompt=e;if(state)render();});window.addEventListener('appinstalled',()=>{deferredInstallPrompt=null;if(state)render();toast('Đã cài ứng dụng Hofuda lên thiết bị.');});}
if(typeof navigator!=='undefined'&&'serviceWorker'in navigator&&(location?.protocol==='https:'||location?.hostname==='localhost'||location?.hostname==='127.0.0.1')){navigator.serviceWorker.register('/sw.js').catch(()=>{});}
init();
