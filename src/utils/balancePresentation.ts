/** An unavailable amount must never be silently presented as a confirmed zero. */
export const confirmedMoney = (value: unknown): number | null =>
 typeof value === 'number' && Number.isFinite(value) ? value : null;
export const accountCreditSummary = (accounts: Array<{xeroLinked:boolean;balance:number|null}>) => {
 const linked=accounts.filter(a=>a.xeroLinked);
 const known=linked.filter(a=>confirmedMoney(a.balance)!==null);
 return {knownTotal:Math.round(known.reduce((sum,a)=>sum+a.balance!,0)*100)/100,missing:linked.length-known.length,complete:known.length===linked.length};
};

const bendigoTime = new Intl.DateTimeFormat('en-AU', {
  timeZone: 'Australia/Melbourne', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit',
});

export const lastBalanceCheck = (checkedAt?: string) =>
  checkedAt && Number.isFinite(Date.parse(checkedAt)) ? 'Last checked ' + bendigoTime.format(new Date(checkedAt)) : 'Not checked yet';
