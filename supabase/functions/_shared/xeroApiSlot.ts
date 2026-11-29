export async function waitForXeroSlot(client: any, limits: { minute: number; day: number; spacing: number; maxWait: number }, sleep: (ms: number) => Promise<unknown>) {
  if (!client) throw Object.assign(new Error('Xero request scheduling is unavailable.'), {status:503});
  for (let attempt=0; attempt<8; attempt++) {
    const {data,error}=await client.rpc('claim_xero_api_slot',{max_calls_per_minute:limits.minute,max_calls_per_day:limits.day,spacing_ms:limits.spacing});
    if(error) throw Object.assign(new Error('Xero request scheduling is unavailable. Please try again shortly.'),{status:503});
    if(data?.granted===true)return;
    const delay=Math.max(250,Number(data?.waitMs||limits.spacing||1000));
    if(delay>limits.maxWait)throw Object.assign(new Error(`Xero is busy. Please retry in about ${Math.ceil(delay/1000)} seconds.`),{status:429,retryAfterSeconds:Math.ceil(delay/1000)});
    await sleep(delay);
  }
  throw Object.assign(new Error('Xero is busy. Please retry in about 30 seconds.'),{status:429,retryAfterSeconds:30});
}

