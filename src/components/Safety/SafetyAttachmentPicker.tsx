import React, { useEffect, useId, useState } from 'react';
import { FileText, ImagePlus, LockKeyhole, Upload, X } from 'lucide-react';
import type { SafetyUpload } from './SafetyReportAttachments';

export const attachmentSize = (bytes: number) => bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;

function PendingFile({ item, disabled, onRemove }: { item: SafetyUpload; disabled: boolean; onRemove: () => void }) {
  const [preview, setPreview] = useState('');
  useEffect(() => {
    if (item.kind !== 'photo') return;
    const url = URL.createObjectURL(item.file); setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [item.file, item.kind]);
  return <div className="flex min-w-0 items-center gap-3 rounded-xl border border-slate-200 bg-white p-2.5">
    {preview ? <img src={preview} alt="" className="h-12 w-12 shrink-0 rounded-lg object-cover" /> : <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-700"><FileText className="h-5 w-5" /></span>}
    <div className="min-w-0 flex-1"><p title={item.file.name} className="truncate text-sm font-medium text-slate-800">{item.file.name}</p><p className="mt-0.5 text-xs text-slate-500">{attachmentSize(item.file.size)} · {disabled ? 'Uploading…' : 'Ready to upload'}</p></div>
    <button type="button" disabled={disabled} onClick={onRemove} aria-label={`Remove ${item.file.name}`} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-red-50 hover:text-red-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600 disabled:opacity-40"><X className="h-4 w-4" /></button>
  </div>;
}

function UploadArea({kind, files, disabled, addFiles, remove}: {kind: SafetyUpload['kind']; files: SafetyUpload[]; disabled: boolean; addFiles: (files: FileList, kind: SafetyUpload['kind']) => void; remove: (id: string) => void}) {
  const id=useId();
  const [dragging,setDragging]=useState(false);
  const photo=kind==='photo';
  const Icon=photo?ImagePlus:FileText;
  return <div className="min-w-0 space-y-3">
    <div className="flex items-center justify-between"><h4 className="text-sm font-semibold text-slate-800">{photo?'Photos':'Written reports'}</h4>{files.length>0 && <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">{files.length}</span>}</div>
    <label htmlFor={id} onDragOver={event=>{event.preventDefault(); if(!disabled)setDragging(true);}} onDragLeave={()=>setDragging(false)} onDrop={event=>{event.preventDefault(); setDragging(false); if(!disabled)addFiles(event.dataTransfer.files,kind);}}
      className={`group relative flex min-h-40 flex-col items-center justify-center rounded-xl border-2 border-dashed p-4 text-center transition focus-within:ring-2 focus-within:ring-blue-600 focus-within:ring-offset-2 ${disabled?'cursor-wait opacity-50': 'cursor-pointer'} ${dragging?'border-blue-500 bg-blue-50':'border-slate-200 bg-slate-50/60 hover:border-blue-400 hover:bg-blue-50/50'}`}>
      <input id={id} aria-label={photo?'Add photos':'Upload written reports'} type="file" multiple disabled={disabled} accept={photo?'.jpg,.jpeg,.png,.webp':'.pdf,.doc,.docx'} className="sr-only" onChange={event=>{if(event.target.files)addFiles(event.target.files,kind);event.target.value='';}} />
      <span className="mb-3 flex h-10 w-10 items-center justify-center rounded-xl bg-white text-blue-700 shadow-sm ring-1 ring-slate-200"><Icon className="h-5 w-5" /></span>
      <span className="text-sm font-semibold text-blue-700">{photo?'Choose photos':'Choose documents'}</span>
      <span className="mt-1 text-xs text-slate-500">or drag and drop here</span>
      <span className="mt-3 text-xs text-slate-400">{photo?'JPG, PNG, WebP':'PDF, Word'} · up to 20 MB each</span>
    </label>
    <div className="space-y-2">{files.map(item=><PendingFile key={item.id} item={item} disabled={disabled} onRemove={()=>remove(item.id)} />)}</div>
  </div>;
}

export function SafetyAttachmentPicker({uploads, disabled, addFiles, remove}: {uploads: SafetyUpload[]; disabled: boolean; addFiles: (files: FileList, kind: SafetyUpload['kind'])=>void; remove: (id: string)=>void}) {
  return <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
    <div className="flex items-center gap-3 border-b border-slate-100 px-4 py-4 sm:px-5"><Upload className="h-5 w-5 text-slate-500" /><div className="flex-1"><h3 className="font-semibold text-slate-900">Supporting files <span className="ml-1 text-xs font-normal text-slate-400">Optional</span></h3><p className="mt-0.5 text-xs text-slate-500">Add a written account or photos of the incident.</p></div></div>
    <div className="grid gap-5 p-4 sm:grid-cols-2 sm:p-5">{(['written_report','photo'] as const).map(kind=><UploadArea key={kind} kind={kind} files={uploads.filter(item=>item.kind===kind)} disabled={disabled} addFiles={addFiles} remove={remove} />)}</div>
    <div className="flex items-start gap-2 border-t border-slate-100 bg-slate-50 px-4 py-3 text-xs leading-5 text-slate-500 sm:px-5"><LockKeyhole className="mt-0.5 h-3.5 w-3.5 shrink-0" /><span>Private to you and authorised staff. Files are hidden from involved members to protect the reporter’s identity.</span></div>
  </section>;
}
