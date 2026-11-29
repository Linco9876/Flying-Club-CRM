const aliases:Record<string,string>={requests:'sent',request:'sent',clicks:'click',hardBounces:'hardBounce',softBounces:'softBounce',bounces:'bounce'};
export function normaliseScholarshipEvent(raw:Record<string,unknown>){
 const event=aliases[String(raw.event)]||String(raw.event);
 if(!['sent','delivered','opened','uniqueOpened','click','hardBounce','softBounce','bounce','blocked','invalid','error','spam','deferred','unsubscribed','loadedByProxy'].includes(event))return null;
 const at=Date.parse(String(raw.date));
 if(!Number.isFinite(at)||!raw.messageId||!raw.email)return null;
 let link:string|null=null;
 if(event==='click'&&raw.link){try{const u=new URL(String(raw.link));if(['http:','https:'].includes(u.protocol))link=u.origin+u.pathname;}catch{/* Omit invalid URLs and tokens. */}}
 return {provider_id:String(raw.messageId),email:String(raw.email).trim().toLowerCase(),event,occurred_at:new Date(at).toISOString(),link,reason:raw.reason?String(raw.reason).slice(0,500):null};
}
export function matchHistoricalScholarshipMessage(message:{email:string;subject:string;accepted_at:string},rows:Record<string,unknown>[]){
 const matches=rows.filter(r=>String(r.email).toLowerCase()===message.email.toLowerCase()&&r.subject===message.subject&&Math.abs(Date.parse(String(r.date))-Date.parse(message.accepted_at))<120000);
 return matches.length===1&&typeof matches[0].messageId==='string'?matches[0].messageId:null;
}
