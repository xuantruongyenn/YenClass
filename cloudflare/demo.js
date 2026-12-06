import {emptyState,todayVN,monthOf,generateSessions,rosterForSession,setAttendance,createInvoice,recordPayment,addMakeup,createSupplementaryPlan,createSupplementarySession,addSupplementaryStudent,addInvoiceCharge,deleteEntity,validateState} from '../public/model.js';
const shiftDay=(date,n)=>{const d=new Date(date+'T12:00:00Z');d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10);};
const shiftMonth=(month,n)=>{const d=new Date(month+'-15T12:00:00Z');d.setUTCMonth(d.getUTCMonth()+n);return d.toISOString().slice(0,7);};
/** Fictional showcase only: never reads or copies the owner's classroom. */
export function createShowcaseState(referenceDate=todayVN()) {
 const current=monthOf(referenceDate),previous=shiftMonth(current,-1),next=shiftMonth(current,1),start=previous+'-01';
 const state=emptyState();state.settings={...state.settings,teacherName:'Hofuda · Dữ liệu mẫu',demo:true,demoReferenceDate:referenceDate};
 state.classes=[
  {id:'demo_k1',name:'Toán K1',subject:'Nền tảng và tư duy toán',days:[1,5],slots:[{day:1,start:'17:00',end:'19:00'},{day:5,start:'18:00',end:'20:00'}],start:'17:00',end:'19:00',rate:100000,color:'#087e8b',startDate:start,active:true},
  {id:'demo_k2',name:'Toán K2',subject:'Đại số và hình học',days:[2,4],slots:[{day:2,start:'17:30',end:'19:30'},{day:4,start:'18:00',end:'20:00'}],start:'17:30',end:'19:30',rate:120000,color:'#b68b43',startDate:start,active:true},
  {id:'demo_k3',name:'Luyện thi K3',subject:'Ôn tập và luyện đề',days:[3,6],start:'17:00',end:'19:00',rate:150000,color:'#7e75a8',startDate:start,active:true}
 ];
 const names=['Nguyễn Minh An','Trần Khánh Linh','Lê Hoàng Nam','Phạm Thảo Vy','Vũ Minh Khang','Đỗ Bảo Ngọc','Bùi Gia Phúc','Nguyễn Gia Hân','Trần Minh Đức','Lê Phương Chi','Hoàng Minh Châu','Phan Đức Anh','Đặng Hà My','Ngô Quốc Bảo','Võ Bảo Trâm','Dương Minh Tuấn','Đinh Thùy Dương','Mai Đức Huy'];
 const parents=['Chị Nguyễn Thu Hà','Anh Trần Quốc Hùng','Chị Lê Thanh Mai','Anh Phạm Văn Dũng','Chị Vũ Ngọc Lan','Anh Đỗ Minh Quang','Chị Bùi Hương Giang','Anh Nguyễn Hoàng Hải','Chị Trần Kim Oanh','Anh Lê Đức Thắng','Chị Hoàng Phương Thảo','Anh Phan Trọng Nghĩa','Chị Đặng Hải Anh','Anh Ngô Văn Sơn','Chị Võ Ngọc Huyền','Anh Dương Quốc Việt','Chị Đinh Thanh Hương','Anh Mai Tuấn Kiệt'];
 state.students=names.map((name,i)=>({id:'demo_hs'+String(i+1).padStart(2,'0'),name,classId:state.classes[Math.floor(i/6)].id,parentName:parents[i],phone:'',joinedAt:start,rate:i===2?90000:i===8?110000:null,active:true}));
 const plans=[
  {id:'demo_pd_an',title:'Phụ đạo An · Chủ nhật',mode:'private',classId:'demo_k1',days:[7],start:'14:00',end:'15:30',participants:[{studentId:'demo_hs01',rate:180000}]},
  {id:'demo_pd_nhom',title:'Nhóm luyện đề · Tối thứ Tư',mode:'private',classId:'demo_k3',days:[3],start:'19:30',end:'20:30',participants:[{studentId:'demo_hs13',rate:170000},{studentId:'demo_hs14',rate:170000}]},
  {id:'demo_pd_ghep',title:'Bồi dưỡng Vy · Học ghép K2',mode:'join',classId:'demo_k2',days:[4],participants:[{studentId:'demo_hs04',rate:140000}]}
 ];
 for(const options of plans){const plan=createSupplementaryPlan(state,{...options,startDate:start});plan.id=options.id;}
 for(const month of [previous,current,next])generateSessions(state,month);
 for(const s of state.sessions)s.id='demo_buoi_'+(s.planId||s.classId)+'_'+s.originalDate;
 const privateOnce=createSupplementarySession(state,{classId:'demo_k2',title:'Phụ đạo lẻ · Ôn phần phân số',date:shiftDay(referenceDate,2),start:'14:00',end:'15:00',topic:'Củng cố các dạng toán còn nhầm lẫn.',participants:[{studentId:'demo_hs07',rate:160000},{studentId:'demo_hs08',rate:160000}]});privateOnce.id='demo_pd_le';
 const future=state.sessions.filter(s=>s.date>referenceDate&&s.status==='scheduled').sort((a,b)=>(a.date+a.start).localeCompare(b.date+b.start));
 const join=future.find(s=>s.classId==='demo_k1'&&!s.kind);
 if(join)addSupplementaryStudent(state,join.id,'demo_hs15',130000,'Phụ đạo lẻ · Học ghép K1');
 for(const s of state.sessions.filter(s=>s.date<referenceDate)) {
  s.status='completed';s.topic=s.planId?'Chữa bài và luyện tập theo nhu cầu từng học sinh.':s.classId==='demo_k1'?'Phân số, tỉ số và bài toán có lời văn':s.classId==='demo_k2'?'Biểu thức đại số và các bài toán hình học':'Luyện đề tổng hợp và chữa lỗi thường gặp';
  s.homeworkAssigned=true;s.homework='Hoàn thành bài 1–5 trong phiếu luyện tập; gửi trước buổi học tiếp theo.';
  for(const [i,student] of rosterForSession(state,s).entries()) {
   const status=(i+Number(s.date.slice(-2)))%17===0?'absent':'present';setAttendance(state,s.id,student.id,status);
   const a=s.attendance[student.id];a.submitted=status==='present'&&(i+Number(s.date.slice(-2)))%4!==0;a.reviewed=a.submitted&&(i+Number(s.date.slice(-2)))%3!==0;
   if(status==='absent')a.note='Xin nghỉ có báo trước.';else if(!a.reviewed)a.note='Cần gửi nhận xét sau khi chữa bài.';
  }
 }
 const pastK1=state.sessions.filter(s=>s.classId==='demo_k1'&&!s.kind&&s.date<referenceDate).sort((a,b)=>b.date.localeCompare(a.date));
 const makeupTarget=future.find(s=>s.classId==='demo_k2'&&!s.kind);
 if(pastK1[0]&&makeupTarget)addMakeup(state,pastK1[0].id,'demo_hs02',makeupTarget.id);
 const pastTarget=state.sessions.filter(s=>s.classId==='demo_k2'&&!s.kind&&s.date<referenceDate).sort((a,b)=>b.date.localeCompare(a.date))[0];
 const pastSource=pastK1.find(s=>pastTarget&&s.date<=pastTarget.date);
 if(pastSource&&pastTarget){addMakeup(state,pastSource.id,'demo_hs03',pastTarget.id);setAttendance(state,pastTarget.id,'demo_hs03','present');}
 const moved=future.find(s=>s.classId==='demo_k1'&&!s.kind&&s.id!==join?.id);
 if(moved){moved.date=shiftDay(moved.originalDate,1);moved.start='20:15';moved.end='21:30';moved.rescheduleNote='Giáo viên có việc, chuyển sang ngày hôm sau.';}
 const cancelled=future.find(s=>s.classId==='demo_k3'&&!s.kind);if(cancelled)cancelled.status='cancelled';
 for(const s of state.sessions.filter(s=>s.date===referenceDate&&s.status==='scheduled')) {
  s.topic='Ôn lại kiến thức và luyện bài vận dụng.';s.homeworkAssigned=true;s.homework='Làm bài 1–4 trong phiếu số 6.';
  const students=rosterForSession(state,s);if(students[0])setAttendance(state,s.id,students[0].id,'present');if(students[1])setAttendance(state,s.id,students[1].id,'absent');
 }
 deleteEntity(state,'student','demo_hs18',referenceDate);
 for(const [index,student] of state.students.entries())for(const month of [previous,current]) {
  if(month===current&&index%6===5)continue;
  const invoice=createInvoice(state,student.id,month);invoice.createdAt=referenceDate+'T00:00:00.000Z';
  if([0,3,7].includes(index))addInvoiceCharge(state,student.id,month,{label:index===0?'Bộ học liệu tháng':index===3?'Sách bài tập':'In phiếu luyện tập',amount:index===0?80000:index===3?120000:50000,date:month+'-01'});
  if(index===4&&invoice.total>=20000){invoice.lines.push({sessionId:null,date:null,label:'Giảm phí khuyến học',amount:-20000});invoice.total-=20000;}
  const status=index%5;if(status<3||month===previous)invoice.notifiedAt=referenceDate+'T01:00:00.000Z';
  if(invoice.total>0&&(status===0||month===previous))recordPayment(invoice,invoice.total,month===previous?previous+'-28':referenceDate,'Chuyển khoản');
  else if(status===1&&invoice.total>=2000)recordPayment(invoice,Math.floor(invoice.total/2000)*1000,referenceDate,'Đóng trước một phần');
  invoice.id='demo_phieu_'+student.id+'_'+month;invoice.payments.forEach((p,i)=>p.id='demo_thu_'+student.id+'_'+month+'_'+i);
 }
 state.sessions.sort((a,b)=>(a.date+a.start).localeCompare(b.date+b.start));validateState(state);return state;
}
