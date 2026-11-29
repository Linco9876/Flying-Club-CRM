/** An unavailable amount must never be silently presented as a confirmed zero. */
export const confirmedMoney = (value: unknown): number | null =>
 typeof value === 'number' && Number.isFinite(value) ? value : null;
export const accountCreditSummary = (accounts: Array<{xeroLinked:boolean;balance:number|null}>) => {
 const linked=accounts.filter(a=>a.xeroLinked);
 const known=linked.filter(a=>confirmedMoney(a.balance)!==null);
 return {knownTotal:Math.round(known.reduce((sum,a)=>sum+a.balance!,0)*100)/100,missing:linked.length-known.length,complete:known.length===linked.length};
};
