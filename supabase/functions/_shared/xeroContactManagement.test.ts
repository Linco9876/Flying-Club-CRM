import {assertContactManagementConnection,contactDetailsPayload} from './xeroContactManagement.ts';
const assert=(v:unknown)=>{if(!v)throw Error('Assertion failed')};
const throws=(f:()=>unknown)=>{let failed=false;try{f()}catch{failed=true}assert(failed)};
Deno.test('contacts allowed in verified organisation while financial posting remains disabled',()=>{
 assertContactManagementConnection({tenant_id:'bfc',expected_tenant_id:'bfc',posting_enabled:false});
 for(const c of [{tenant_id:'bfc'},{tenant_id:'wrong',expected_tenant_id:'bfc'},{tenant_id:'bfc',expected_tenant_id:'bfc',disconnected_at:'today'}])throws(()=>assertContactManagementConnection(c));
});
Deno.test('contact payload has only contact details and preserves other contact fields',()=>{
 const result=contactDetailsPayload({name:'Member',email:'member@example.com',phone:'0400000000',address:'New street'},{ContactID:'existing',ContactStatus:'ACTIVE',Phones:[{PhoneType:'DEFAULT',PhoneNumber:'123'},{PhoneType:'MOBILE',PhoneNumber:'old'}],Addresses:[{AddressType:'POBOX',AddressLine1:'Box 1'},{AddressType:'STREET',AddressLine1:'Old street',City:'Bendigo'}],BankAccountDetails:'secret',Balances:{}});
 assert(result.ContactID==='existing');assert(result.Phones.length===2);assert(result.Addresses[1].City==='Bendigo');assert(!('BankAccountDetails' in result));assert(!('Balances' in result));
 const blank=contactDetailsPayload({name:'Member',email:'m@example.com'});assert(!blank.Phones&&!blank.Addresses);
 throws(()=>contactDetailsPayload({name:'Member',email:'m@example.com'},{ContactStatus:'ARCHIVED'}));
 throws(()=>contactDetailsPayload({name:'Member'}));
});
Deno.test('only explicit contact endpoint bypasses billing gate; worker and tenant guards retained',async()=>{
 const source=await Deno.readTextFile(new URL('../xero-sync/index.ts',import.meta.url));
 assert(source.includes("if(action !== 'process-flight-billing' && !readOnlyXeroActions.has(action) && !['manage-member-contact','manual-membership-invoice','preview-membership-credit','apply-membership-credit','clean-membership-reference','process-membership-applications','retry-reviewed-membership-applications'].includes(action)) await assertBillingActionsEnabled(adminClient)"));
 const block=source.split('if (action === "manage-member-contact") {')[1].split('if (action === "sync-member-contact")')[0];
 assert(block.includes('auth.actorType === "worker"'));assert(block.includes('assertContactManagementConnection(ctx.connection)'));assert(block.includes("path:'Contacts'"));assert(!block.includes('syncMemberContact('));assert(block.includes('link_verified_xero_contact'));
});
