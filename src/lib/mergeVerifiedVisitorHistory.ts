import { supabase } from './supabase';
import { getSupabaseFunctionErrorMessage } from './supabaseFunctionErrors';
const pending = new Map<string, Promise<unknown>>();
export function mergeVerifiedVisitorHistory(userId: string): Promise<unknown> {
 const existing = pending.get(userId);
 if (existing) return existing;
 const request = (async () => {
  const {data,error}=await supabase.functions.invoke('invite-user',{body:{action:'merge_matching_visitors'}});
  if(error)throw new Error(await getSupabaseFunctionErrorMessage(error,'Your previous visitor records could not be linked. Please contact the club.'));
  return data;
 })();
 pending.set(userId,request);
 void request.finally(()=>pending.delete(userId)).catch(()=>{});
 return request;
}
