import {emptyState,uid,generateSessions,setAttendance,createInvoice,recordPayment,rosterForSession} from '../../public/model.js';
export function largeBook({classes=5,perClass=20,months=12}={}){
 const s=emptyState();for(let c=0;c<classes;c++){
  const cls={id:uid('lop'),name:'Toán lớp '+(c+1),days:[2,5],start:'17:30',end:'19:30',rate:100000,startDate:'2026-01-01',active:true};s.classes.push(cls);
  for(let i=0;i<perClass;i++)s.students.push({id:uid('hs'),name:'Học sinh giả lập '+(c*perClass+i+1),parentName:'Phụ huynh mẫu',phone:'',classId:cls.id,joinedAt:'2026-01-01',active:true,rate:100000});
 }
 for(let n=0;n<months;n++){
  const month=new Date(Date.UTC(2026+Math.floor(n/12),n%12,1)).toISOString().slice(0,7);generateSessions(s,month);
  for(const lesson of s.sessions.filter(x=>x.date.startsWith(month))){lesson.status='completed';lesson.topic='Ôn tập kiến thức và luyện các dạng bài tập vận dụng.';lesson.homeworkAssigned=true;lesson.homework='Hoàn thành các bài tập trong phiếu và nộp trước buổi học tiếp theo.';for(const st of rosterForSession(s,lesson)){setAttendance(s,lesson.id,st.id,'present');Object.assign(lesson.attendance[st.id],{submitted:true,reviewed:true});}}
  for(const st of s.students){const invoice=createInvoice(s,st.id,month);invoice.notifiedAt=month+'-28T10:00:00.000Z';recordPayment(invoice,invoice.total,month+'-28','Chuyển khoản mẫu');}
 }
 return s;
}
