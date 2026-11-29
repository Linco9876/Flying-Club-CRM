export function assertContactManagementConnection(connection: any) {
  if (!connection?.tenant_id || connection.tenant_id !== connection.expected_tenant_id || connection.disconnected_at) {
    throw new Error('Connect the verified Bendigo Flying Club Xero organisation before changing contacts.');
  }
}
export function contactDetailsPayload(member: any, existing: any = null) {
  if (!String(member.name || '').trim() || !String(member.email || '').trim()) throw new Error('Save the member’s name and email before syncing to Xero.');
  if (existing && existing.ContactStatus !== 'ACTIVE') throw new Error('The linked Xero contact is archived. Link an active contact first.');
  const payload: any = { Name: member.name.trim(), EmailAddress: member.email.trim() };
  if (existing) payload.ContactID = existing.ContactID;
  const phone = String(member.mobile_phone || member.phone || '').trim();
  if (phone) payload.Phones = [...(existing?.Phones || []).filter((p:any)=>p.PhoneType !== 'MOBILE'), { PhoneType:'MOBILE', PhoneNumber:phone }];
  const address = String(member.address || '').trim();
  if (address) payload.Addresses = [...(existing?.Addresses || []).filter((a:any)=>a.AddressType !== 'STREET'), { ...(existing?.Addresses || []).find((a:any)=>a.AddressType === 'STREET'), AddressType:'STREET', AddressLine1:address }];
  return payload;
}
