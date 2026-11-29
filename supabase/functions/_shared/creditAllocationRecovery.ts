export function verifyExistingAllocation(credit:any, allocationId:string, expected:{contactId:string;invoiceId:string;amount:number}) {
 if(!Number.isFinite(expected.amount) || Math.round(expected.amount*100)<=0 || !allocationId || !expected.invoiceId)throw new Error('Recovery requires a positive receipt amount and allocation identifiers.');
 if(!expected.contactId || credit?.Contact?.ContactID!==expected.contactId)throw new Error('The Xero credit belongs to a different member.');
 if(['VOIDED','DELETED','CANCELLED'].includes(credit.Status))throw new Error('The Xero credit is no longer valid.');
 const allocation=(credit.Allocations||[]).find((a:any)=>a.AllocationID===allocationId);
 if(!allocation || allocation.Invoice?.InvoiceID!==expected.invoiceId)throw new Error('This allocation is not attached to the flight invoice.');
 if(!Number.isFinite(Number(allocation.Amount)) || Number(allocation.Amount)<=0 || ['DELETED','VOIDED'].includes(allocation.Status) || Math.round(Number(allocation.Amount)*100)!==Math.round(expected.amount*100))throw new Error('The allocation must match the full receipt amount. Partial allocations need bookkeeping review.');
 return {invoiceId:expected.invoiceId,contactId:expected.contactId,amountCents:Math.round(Number(allocation.Amount)*100),allocationId};
}
