import React, { useState } from 'react';
import { StudentForm } from '../../src/components/Students/StudentForm';
import { createRoot } from 'react-dom/client';
import { XeroContactPanel } from '../../src/components/Students/XeroContactPanel';
import '../../src/index.css';
const student={id:'member-1',name:'Test Member',email:'saved@example.com',xeroContactId:location.search.includes('unlinked')?undefined:'old',xeroContactName:'Current Contact'} as any;
function EditFixture(){const [current,setCurrent]=useState(student);return <StudentForm isOpen isEdit student={current} onClose={()=>{}} onSubmit={async()=>{(window as any).submitted=true;}} additionalSections={<XeroContactPanel student={current} canManage onChanged={()=>setCurrent({...current,xeroContactName:'Refreshed Contact'})} />} />;}
createRoot(document.getElementById('root')!).render(location.search.includes('editform')?<EditFixture />:<form onSubmit={e=>{e.preventDefault();(window as any).submitted=true;}} className="mx-auto max-w-lg p-4"><XeroContactPanel student={student} canManage={!location.search.includes('nonadmin')} onChanged={()=>{(window as any).changed=((window as any).changed||0)+1;}} /></form>);
