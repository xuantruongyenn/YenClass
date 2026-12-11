const $=selector=>document.querySelector(selector);
const hex=bytes=>Array.from(new Uint8Array(bytes),x=>x.toString(16).padStart(2,'0')).join('');
async function proof(password,salt,iterations){
 const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(password),'PBKDF2',false,['deriveBits']);
 const bytes=Uint8Array.from(salt.match(/../g),x=>parseInt(x,16));
 return hex(await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',salt:bytes,iterations},key,256));
}
async function api(path,data){
 const response=await fetch('/api/auth/'+path,{method:data?'POST':'GET',credentials:'same-origin',cache:'no-store',...(data?{headers:{'content-type':'application/json'},body:JSON.stringify(data)}:{})});
 const value=await response.json();if(!response.ok)throw new Error(value.error||'Chưa xử lý được yêu cầu.');return value;
}
const busy=value=>document.querySelectorAll('button').forEach(button=>{button.disabled=value;});
function message(value,tone='error'){const el=$('#message');el.textContent=value;if(el.dataset)el.dataset.tone=tone;}
const MIN_PASSWORD_LENGTH=8;
function readSecurityAnswers(form){
 return [form.elements.sq1?.value,form.elements.sq2?.value,form.elements.sq3?.value].map(v=>typeof v==='string'?v.trim():'');
}
function passwordScore(pw){
 if(!pw)return {level:0,text:'Tối thiểu 8 ký tự. Nên kết hợp chữ và số.'};
 if(pw.length<MIN_PASSWORD_LENGTH)return {level:1,text:'Còn thiếu '+(MIN_PASSWORD_LENGTH-pw.length)+' ký tự nữa (tối thiểu 8 ký tự).'};
 let kinds=0;
 if(/[a-z]/.test(pw))kinds++;
 if(/[A-Z]/.test(pw))kinds++;
 if(/[0-9]/.test(pw))kinds++;
 if(/[^a-zA-Z0-9]/.test(pw))kinds++;
 if(pw.length>=14&&kinds>=3)return {level:4,text:'Rất mạnh · An toàn cao.'};
 if(pw.length>=10&&kinds>=2)return {level:3,text:'Khá mạnh · Đạt chuẩn bảo vệ sổ lớp.'};
 return {level:2,text:'Đạt tối thiểu · Thêm chữ hoa, số hoặc ký tự đặc biệt để mạnh hơn.'};
}
let currentEmail='';
async function loginWith(email,password){
 const options=await api('options?email='+encodeURIComponent(email));
 if(options.iterations!==600000||!/^[a-f0-9]{32}$/.test(options.salt))throw new Error('Cấu hình đăng nhập không hợp lệ.');
 const derived=await proof(password,options.salt,options.iterations);
 return api('login',{email,proof:derived});
}
async function init(){
 try{const status=await api('status'),u=new URL(location.href),registering=u.pathname==='/register',forgot=u.pathname==='/forgot'||u.searchParams.has('forgot');
 if(!status.authenticated){
  $('#login-form').hidden=registering||forgot;$('#register-form').hidden=!registering;
  const ff=$('#forgot-form');if(ff)ff.hidden=!forgot;
  if(registering){document.title='Tạo tài khoản · Hofuda';$('#description').textContent='Một tài khoản cho việc dạy thêm của riêng thầy/cô.';}
  else if(forgot){document.title='Khôi phục mật khẩu · Hofuda';$('#description').textContent='Đặt lại mật khẩu mới bằng 3 câu hỏi bí mật.';}
  else if(u.searchParams.get('demo')==='1'){$('#try-demo')?.click();}
  return;
 }
 currentEmail=status.email||status.username||'';
 if(registering||forgot){$('#description').textContent='Bạn đang đăng nhập tài khoản '+currentEmail;message('Đăng xuất trước khi thực hiện thao tác này cho tài khoản khác.');$('#account-actions').hidden=false;return;}
 if(!status.mustChangePassword&&!u.searchParams.has('password')){location.replace('/');return;}
 $('#password-form').hidden=status.demoAccount;$('#account-actions').hidden=false;
 if(status.demoAccount)message('Tài khoản demo dùng chung. Mỗi phiên có sổ mẫu riêng trong 2 giờ.','info');
 $('#description').textContent='Tài khoản '+currentEmail;
 if(status.mustChangePassword){$('#password-notice').textContent='Đây là lần đăng nhập đầu tiên. Bạn cần đặt mật khẩu mới trước khi mở sổ lớp.';$('#account-actions a').hidden=true;}
 }catch(error){message(error.message);}
}
$('#login-form').addEventListener('submit',async event=>{event.preventDefault();busy(true);message('Đang đăng nhập…','info');const form=event.currentTarget;
 try{const result=await loginWith(form.elements.email.value.trim(),form.elements.password.value);form.reset();location.replace(result.mustChangePassword?'/login?password=1':'/');}catch(error){message(error.message);busy(false);}
});
$('#register-form').addEventListener('submit',async event=>{
 event.preventDefault();const form=event.currentTarget,password=form.elements.password.value,email=form.elements.email.value.trim();
 if(!email)return message('Vui lòng nhập địa chỉ email.');
 if(password.length<MIN_PASSWORD_LENGTH)return message('Mật khẩu cần ít nhất 8 ký tự.');
 if(password!==form.elements.confirmPassword.value)return message('Hai lần nhập mật khẩu chưa khớp.');
 const securityAnswers=readSecurityAnswers(form);
 if(securityAnswers.some(a=>!a))return message('Vui lòng trả lời đầy đủ cả 3 câu hỏi bí mật.');
 busy(true);message('Đang tạo sổ lớp riêng…','info');
 try{const salt=hex(crypto.getRandomValues(new Uint8Array(16)));const derived=await proof(password,salt,600000);const payload={email,displayName:form.elements.displayName.value,salt,proof:derived,securityAnswers};await api('register',payload);form.reset();location.replace('/');}catch(error){message(error.message);busy(false);}
});
$('#forgot-form')?.addEventListener('submit',async event=>{
 event.preventDefault();const form=event.currentTarget,next=form.elements.newPassword.value,email=form.elements.email.value.trim();
 if(!email)return message('Vui lòng nhập địa chỉ email.');
 if(next.length<MIN_PASSWORD_LENGTH)return message('Mật khẩu mới cần ít nhất 8 ký tự.');
 if(next!==form.elements.confirmPassword.value)return message('Hai lần nhập mật khẩu mới chưa khớp.');
 const securityAnswers=readSecurityAnswers(form);
 if(securityAnswers.some(a=>!a))return message('Vui lòng trả lời đầy đủ cả 3 câu hỏi bí mật.');
 busy(true);message('Đang xác minh câu hỏi bí mật…','info');
 try{const salt=hex(crypto.getRandomValues(new Uint8Array(16)));const derived=await proof(next,salt,600000);await api('recover',{email,securityAnswers,newSalt:salt,newProof:derived});form.reset();location.replace('/');}catch(error){message(error.message);busy(false);}
});
$('#try-demo').addEventListener('click',async()=>{busy(true);message('Đang mở sổ mẫu demo…','info');try{await loginWith('demo','LopCoYen@2026');location.replace('/');}catch(error){message(error.message);busy(false);}});
$('#password-form').addEventListener('submit',async event=>{event.preventDefault();const form=event.currentTarget,oldPassword=form.elements.oldPassword.value,next=form.elements.newPassword.value;
 if(next.length<MIN_PASSWORD_LENGTH)return message('Mật khẩu mới cần ít nhất 8 ký tự.');if(next!==form.elements.confirmPassword.value)return message('Hai lần nhập mật khẩu mới chưa khớp.');if(oldPassword===next)return message('Chọn mật khẩu mới khác mật khẩu hiện tại.');busy(true);message('Đang lưu mật khẩu…','info');
 try{const options=await api('options?email='+encodeURIComponent(currentEmail)),salt=hex(crypto.getRandomValues(new Uint8Array(16)));const [oldProof,newProof]=await Promise.all([proof(oldPassword,options.salt,options.iterations),proof(next,salt,options.iterations)]);await api('password',{oldProof,newProof,newSalt:salt});form.reset();location.replace('/');}catch(error){message(error.message);busy(false);}
});
$('#logout').addEventListener('click',async()=>{busy(true);try{await api('logout',{});location.replace('/login');}catch(error){message(error.message);busy(false);}});
if(typeof document.addEventListener==='function'){
 document.addEventListener('click',e=>{const btn=e.target?.closest?.('.pw-toggle');if(!btn)return;const input=btn.parentElement?.querySelector?.('input');if(!input)return;const show=input.type==='password';input.type=show?'text':'password';btn.textContent=show?'Ẩn':'Hiện';btn.setAttribute?.('aria-label',show?'Ẩn mật khẩu':'Hiện mật khẩu');});
 document.addEventListener('input',e=>{const meterId=e.target?.dataset?.meter;if(!meterId)return;const box=$('#'+meterId);if(!box)return;const s=passwordScore(e.target.value);box.dataset.level=String(s.level);const lbl=box.querySelector('.pw-label');if(lbl)lbl.textContent=s.text;});
}
if(typeof navigator!=='undefined'&&'serviceWorker'in navigator&&(location.protocol==='https:'||location.hostname==='localhost'||location.hostname==='127.0.0.1')){navigator.serviceWorker.register('/sw.js').catch(()=>{});}
init();
