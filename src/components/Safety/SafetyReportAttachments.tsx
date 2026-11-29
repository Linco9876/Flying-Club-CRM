import React, { useEffect, useState } from 'react';
import { supabase } from '../../lib/supabase';
import toast from 'react-hot-toast';
import { FileText, Image, ArrowUpRight, LockKeyhole } from 'lucide-react';
import { attachmentSize } from './SafetyAttachmentPicker';

export type SafetyUpload = { id: string; file: File; kind: 'written_report' | 'photo' };
export async function setSafetyUploadsPending(reportId: string, pending: boolean) {
  const {error}=await supabase.rpc('safety_report_upload_delivery',{p_report_id:reportId,p_pending:pending});
  if(error) throw error;
}
const types: Record<string,string> = {pdf:'application/pdf',doc:'application/msword',docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',webp:'image/webp'};
export function safetyUploadType(file: File, kind: SafetyUpload['kind']) {
  const extension=file.name.split('.').pop()?.toLowerCase() || '';
  const type=types[extension];
  if(!type || (kind==='photo' && !type.startsWith('image/')) || (kind==='written_report' && type.startsWith('image/'))) throw new Error('Use PDF or Word for written reports, and JPG, PNG or WebP for photos.');
  if(file.size===0 || file.size>20*1024*1024) throw new Error('Each attachment must be between 1 byte and 20 MB.');
  return type;
}
export async function uploadSafetyReportFile(reportId: string, item: SafetyUpload) {
  const path=`${reportId}/${item.id}`;
  // A retry after a lost response must not add the same evidence twice.
  const existing=await supabase.from('safety_report_attachments').select('id').eq('id',item.id).maybeSingle();
  if(existing.error) throw existing.error;
  if(existing.data) return;
  const contentType=safetyUploadType(item.file,item.kind);
  const uploaded=await supabase.storage.from('safety-report-files').upload(path,item.file,{contentType,upsert:false});
  if(uploaded.error && !/already exists|duplicate/i.test(uploaded.error.message)) throw uploaded.error;
  const saved=await supabase.from('safety_report_attachments').insert({id:item.id,report_id:reportId,kind:item.kind,filename:item.file.name,storage_path:path,content_type:contentType,size_bytes:item.file.size});
  if(saved.error) throw saved.error;
}
export function SafetyReportAttachments({reportId}: {reportId: string}) {
  const [rows,setRows]=useState<any[]>([]);
  const [error,setError]=useState('');
  const [attempt,setAttempt]=useState(0);
  useEffect(()=>{let active=true; setError(''); setRows([]);
    void supabase.from('safety_report_attachments').select('*').eq('report_id',reportId).order('created_at').then(({data,error})=>{
      if(active) {if(error) setError('Attachments could not be loaded.'); else setRows(data || []);}
    }); return ()=>{active=false;};
  },[reportId,attempt]);
  const open=async(row:any)=>{
    const popup=window.open('about:blank','_blank');
    if(popup) popup.opener=null;
    const {data,error}=await supabase.storage.from('safety-report-files').createSignedUrl(row.storage_path,300,row.kind === 'photo' ? undefined : {download:row.filename});
    if(error || !data) {popup?.close(); toast.error('Unable to open attachment'); return;}
    if(popup) popup.location.href=data.signedUrl; else window.location.assign(data.signedUrl);
  };
  return <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
    <div className="flex items-center justify-between"><h3 className="font-semibold text-slate-900">Attached files</h3><span className="flex items-center gap-1 text-xs text-slate-500"><LockKeyhole className="h-3.5 w-3.5" />Private</span></div>
    {error && <p role="alert">{error} <button type="button" onClick={()=>setAttempt(n=>n+1)}>Retry</button></p>}
    {(['written_report','photo'] as const).map(kind=><div key={kind}><h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500">{kind==='photo'?'Photos':'Written reports'}</h4>
      {rows.filter(row=>row.kind===kind).map(row=><button key={row.id} type="button" onClick={()=>void open(row)} className="mt-2 flex w-full items-center gap-3 rounded-xl border border-slate-200 p-3 text-left transition hover:border-blue-300 hover:bg-blue-50/50"><span className="rounded-lg bg-slate-100 p-2.5 text-blue-700">{kind==='photo'?<Image className="h-5 w-5" />:<FileText className="h-5 w-5" />}</span><span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium text-slate-800">{row.filename}</span><span className="text-xs text-slate-500">{attachmentSize(row.size_bytes)}</span></span><ArrowUpRight className="h-4 w-4 shrink-0 text-slate-400" /></button>)}
      {!rows.some(row=>row.kind===kind) && <p className="mt-2 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-400">No {kind==='photo'?'photos':'documents'} attached</p>}
    </div>)}
  </section>;
}
