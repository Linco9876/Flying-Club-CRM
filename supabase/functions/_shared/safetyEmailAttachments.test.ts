import { selectSafetyEmailAttachments, encodeSafetyAttachment } from './safetyEmailAttachments.ts';
Deno.test('documents and photos attach within a safe email budget; large and unsupported files stay listed',()=>{
 const file=(filename:string,size_bytes:number)=>({id:filename,filename,size_bytes,storage_path:filename});
 const result=selectSafetyEmailAttachments([file('report.pdf',1024),file('photo.jpg',1024),file('photo.png',1024),file('large.pdf',20*1024*1024),file('phone.webp',100),file('statement.docx',1024)]);
 if(result.attached.length!==4 || result.linked.length!==2) throw new Error('Wrong attachment selection');
 if(encodeSafetyAttachment(new Uint8Array([0,1,2,255]).buffer)!=='AAEC/w==') throw new Error('Attachment bytes changed');
});
