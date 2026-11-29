export const BILLING_DISABLED_MESSAGE='Read-only setup: invoices and credits can be viewed, but billing and payment actions are disabled.';
export async function billingActionsEnabled(client:any):Promise<boolean> {
 const {data,error}=await client.from('financial_operation_controls').select('billing_actions_enabled').eq('id',true).single();
 if(error)throw error;
 return data?.billing_actions_enabled===true;
}
export async function assertBillingActionsEnabled(client:any) {
 if(!await billingActionsEnabled(client))throw Object.assign(new Error(BILLING_DISABLED_MESSAGE),{status:409});
}
export const readOnlyXeroActions=new Set(['list-queue','list-contacts','search-contacts','link-contact','list-accounts','list-items','list-tracking-categories','link-existing-aircraft-tracking','save-instructor-area-mappings','create-instructor-area-option','list-tax-rates','inventory-current-tenant','list-mapping-versions','save-mapping-draft','approve-mapping-version']);
