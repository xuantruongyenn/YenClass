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
function stashRecoveryKey(key,username,reason){
 if(!key||typeof sessionStorage==='undefined')return;
 try{sessionStorage.setItem('hofuda_recovery_key',JSON.stringify({key,username,reason}));}catch{}
}
function passwordScore(pw){
 if(!pw)return {level:0,text:'Tối thiểu 12 ký tự. Nên dùng một câu dễ nhớ.'};
 if(pw.length<12)return {level:1,text:'Còn thiếu '+(12-pw.length)+' ký tự nữa (tối thiểu 12 ký tự).'};
 let kinds=0;
 if(/[a-z]/.test(pw))kinds++;
 if(/[A-Z]/.test(pw))kinds++;
 if(/[0-9]/.test(pw))kinds++;
 if(/[^a-zA-Z0-9]/.test(pw))kinds++;
 if(pw.length>=16&&kinds>=3)return {level:4,text:'Rất mạnh · An toàn cao.'};
 if(pw.length>=14&&kinds>=2)return {level:3,text:'Khá mạnh · Đạt chuẩn bảo vệ sổ lớp.'};
 return {level:2,text:'Đạt tối thiểu · Thêm chữ hoa, số hoặc ký tự đặc biệt để mạnh hơn.'};
}
let currentUsername='';
async function init(){
 try{const status=await api('status'),u=new URL(location.href),registering=u.pathname==='/register',forgot=u.pathname==='/forgot'||u.searchParams.has('forgot');
 if(!status.authenticated){
  $('#login-form').hidden=registering||forgot;$('#register-form').hidden=!registering;
  const ff=$('#forgot-form');if(ff)ff.hidden=!forgot;
  if(registering){document.title='Tạo tài khoản · Hofuda';$('#description').textContent='Một tài khoản cho việc dạy thêm của riêng thầy/cô.';}
  else if(forgot){document.title='Khôi phục mật khẩu · Hofuda';$('#description').textContent='Đặt lại mật khẩu mới bằng Mã khôi phục cá nhân.';}
  else if(u.searchParams.get('demo')==='1'){$('#try-demo')?.click();}
  return;
 }
 currentUsername=status.username;
 if(registering||forgot){$('#description').textContent='Bạn đang đăng nhập tài khoản '+status.username;message('Đăng xuất trước khi thực hiện thao tác này cho tài khoản khác.');$('#account-actions').hidden=false;return;}
 if(!status.mustChangePassword&&!u.searchParams.has('password')){location.replace('/');return;}
 $('#password-form').hidden=status.demoAccount;$('#account-actions').hidden=false;
 if(status.demoAccount)message('Tài khoản demo dùng chung. Mỗi phiên có sổ mẫu riêng trong 2 giờ.','info');
 $('#description').textContent='Tài khoản '+status.username;
 if(status.mustChangePassword){$('#password-notice').textContent='Đây là lần đăng nhập đầu tiên. Bạn cần đặt mật khẩu mới trước khi mở sổ lớp.';$('#account-actions a').hidden=true;}
 }catch(error){message(error.message);}
}
$('#login-form').addEventListener('submit',async event=>{event.preventDefault();busy(true);message('Đang đăng nhập…','info');const form=event.currentTarget;
 try{const options=await api('options?username='+encodeURIComponent(form.elements.username.value));if(options.iterations!==600000||!/^[a-f0-9]{32}$/.test(options.salt))throw new Error('Cấu hình đăng nhập không hợp lệ.');const derived=await proof(form.elements.password.value,options.salt,options.iterations);const result=await api('login',{username:form.elements.username.value,proof:derived});form.reset();location.replace(result.mustChangePassword?'/login?password=1':'/');}catch(error){message(error.message);busy(false);}
});
$('#register-form').addEventListener('submit',async event=>{
 event.preventDefault();const form=event.currentTarget,password=form.elements.password.value;
 if(password.length<12)return message('Mật khẩu cần ít nhất 12 ký tự.');
 if(password!==form.elements.confirmPassword.value)return message('Hai lần nhập mật khẩu chưa khớp.');
 busy(true);message('Đang tạo sổ lớp riêng…','info');
 try{const salt=hex(crypto.getRandomValues(new Uint8Array(16)));const derived=await proof(password,salt,600000);const email=form.elements.email?.value?.trim()||'';const payload={username:form.elements.username.value,displayName:form.elements.displayName.value,salt,proof:derived,...(email?{email}:{})};const result=await api('register',payload);stashRecoveryKey(result.recoveryKey,result.username,'register');form.reset();location.replace('/');}catch(error){message(error.message);busy(false);}
});
$('#forgot-form')?.addEventListener('submit',async event=>{
 event.preventDefault();const form=event.currentTarget,next=form.elements.newPassword.value;
 if(next.length<12)return message('Mật khẩu mới cần ít nhất 12 ký tự.');
 if(next!==form.elements.confirmPassword.value)return message('Hai lần nhập mật khẩu mới chưa khớp.');
 busy(true);message('Đang xác minh mã khôi phục…','info');
 try{const salt=hex(crypto.getRandomValues(new Uint8Array(16)));const derived=await proof(next,salt,600000);const result=await api('recover',{username:form.elements.username.value,recoveryKey:form.elements.recoveryKey.value,newSalt:salt,newProof:derived});stashRecoveryKey(result.recoveryKey,result.username,'recover');form.reset();location.replace('/');}catch(error){message(error.message);busy(false);}
});
$('#try-demo').addEventListener('click',()=>{const form=$('#login-form');form.elements.username.value='demo';form.elements.password.value='LopCoYen@2026';form.requestSubmit();});
$('#password-form').addEventListener('submit',async event=>{event.preventDefault();const form=event.currentTarget,oldPassword=form.elements.oldPassword.value,next=form.elements.newPassword.value;
 if(next.length<12)return message('Mật khẩu mới cần ít nhất 12 ký tự.');if(next!==form.elements.confirmPassword.value)return message('Hai lần nhập mật khẩu mới chưa khớp.');if(oldPassword===next)return message('Chọn mật khẩu mới khác mật khẩu hiện tại.');busy(true);message('Đang lưu mật khẩu…','info');
 try{const options=await api('options?username='+encodeURIComponent(currentUsername)),salt=hex(crypto.getRandomValues(new Uint8Array(16)));const [oldProof,newProof]=await Promise.all([proof(oldPassword,options.salt,options.iterations),proof(next,salt,options.iterations)]);await api('password',{oldProof,newProof,newSalt:salt});form.reset();location.replace('/');}catch(error){message(error.message);busy(false);}
});
$('#logout').addEventListener('click',async()=>{busy(true);try{await api('logout',{});location.replace('/login');}catch(error){message(error.message);busy(false);}});
if(typeof document.addEventListener==='function'){
 document.addEventListener('click',e=>{const btn=e.target?.closest?.('.pw-toggle');if(!btn)return;const input=btn.parentElement?.querySelector?.('input');if(!input)return;const show=input.type==='password';input.type=show?'text':'password';btn.textContent=show?'Ẩn':'Hiện';btn.setAttribute?.('aria-label',show?'Ẩn mật khẩu':'Hiện mật khẩu');});
 document.addEventListener('input',e=>{const meterId=e.target?.dataset?.meter;if(!meterId)return;const box=$('#'+meterId);if(!box)return;const s=passwordScore(e.target.value);box.dataset.level=String(s.level);const lbl=box.querySelector('.pw-label');if(lbl)lbl.textContent=s.text;});
}
if(typeof navigator!=='undefined'&&'serviceWorker'in navigator&&(location.protocol==='https:'||location.hostname==='localhost'||location.hostname==='127.0.0.1')){navigator.serviceWorker.register('/sw.js').catch(()=>{});}
init();
