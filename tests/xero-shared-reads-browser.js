async(page)=>{await page.evaluate(async()=>{
 const reads=await import('/src/lib/xeroMemberBalance.ts');const cache=await import('/src/lib/xeroReadCache.ts');
 cache.clearXeroReadCache();const before=window.calls.length;
 await Promise.all([reads.fetchOwnXeroBalance(),reads.fetchOwnXeroInvoices(),reads.fetchUserXeroBalance('member-1')]);
 if(window.calls.length-before!==1)throw new Error('Header/profile/invoices did not share one request');
 await reads.fetchUserXeroBalance('member-1');if(window.calls.length-before!==1)throw new Error('Repeated profile read bypassed cache');
 await reads.fetchOwnXeroInvoices({forceRefresh:true});if(window.calls.length-before!==2)throw new Error('Explicit refresh failed');
 const referenceStart=window.calls.length;await Promise.all([cache.readXeroReference('list-accounts'),cache.readXeroReference('list-accounts')]);
 if(window.calls.length-referenceStart!==1)throw new Error('Settings account lists did not share requests');
 window.xeroReadAuditTest={sharedMemberRequests:1,explicitRefreshRequests:1,sharedReferenceRequests:1};
});}
