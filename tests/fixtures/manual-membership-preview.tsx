import React from 'react';import {createRoot} from 'react-dom/client';import {ManualMembershipInvoiceButton} from '../../src/components/Membership/ManualMembershipInvoiceButton';import '../../src/index.css';
const period={id:'period-1',amountDue:94.93,dueDate:'2026-11-12',financialYearStart:'2026-07-01',financialYearEnd:'2027-06-30',scholarshipContributionAmount:0} as any;
createRoot(document.getElementById('root')!).render(<ManualMembershipInvoiceButton period={period} memberName="Test Member" onCreated={async()=>{(window as any).refreshed=true;}} />);
