import React from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { ProfileBillingCard } from '../../src/components/Profile/ProfileBillingCard';
import '../../src/index.css';

createRoot(document.getElementById('root')!).render(
  <MemoryRouter>
    <Routes>
      <Route path="/" element={
        <main className="max-w-xs p-4">
          <ProfileBillingCard userId="test-user" />
        </main>
      } />
      <Route path="/billing" element={<h1>Balance &amp; billing</h1>} />
    </Routes>
  </MemoryRouter>,
);
