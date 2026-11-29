export type SafetyEmailFile = {id:string;filename:string;storage_path:string;size_bytes:number};
export function selectSafetyEmailAttachments(files: SafetyEmailFile[]) {
  // Reserve headroom for base64 expansion, MIME headers and the report body.
  let remaining=12*1024*1024;
  const attached:SafetyEmailFile[]=[], linked:SafetyEmailFile[]=[];
  for(const file of files) {
    if(/\.(pdf|docx?|jpe?g|png)$/i.test(file.filename) && file.size_bytes<=remaining) { attached.push(file);remaining-=file.size_bytes; }
    else linked.push(file);
  }
  return {attached,linked};
}
export function encodeSafetyAttachment(buffer: ArrayBuffer) {
  const bytes=new Uint8Array(buffer);let binary='';
  for(let i=0;i<bytes.length;i+=8192) binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
  return btoa(binary);
}
