import React from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { ProfileBillingCard } from '../../src/components/Profile/ProfileBillingCard';
import '../../src/index.css';
createRoot(document.getElementById('root')!).render(<MemoryRouter><ProfileBillingCard userId="test-user" /></MemoryRouter>);
