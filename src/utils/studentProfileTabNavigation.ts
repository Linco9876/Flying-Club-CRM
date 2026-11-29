export type StudentProfilePortalSection = 'training' | 'documents' | undefined;

export const requestedTrainingRecord = <T extends { id: string; lessonId?: string | null }>(
  records: T[], recordId: string | null, lessonId: string | null,
): T | undefined => {
  if (recordId) return records.find(record => record.id === recordId);
  if (lessonId) return records.find(record => record.lessonId === lessonId);
  return undefined;
};

export const pilotFilePrimaryTab = (tab: string | null) =>
  tab === 'documents' || tab === 'logbook' ? tab : 'training';

export const shouldUseTrainingSubtab = ({
  tabId,
  activeTab,
  isOwnStudentPortal,
  portalSection,
}: {
  tabId: string;
  activeTab: string;
  isOwnStudentPortal: boolean;
  portalSection: StudentProfilePortalSection;
}) => {
  if (tabId === 'training' || tabId === 'reviews') return true;
  if (activeTab !== 'training') return false;

  return isOwnStudentPortal
    && portalSection === 'training'
    && (tabId === 'exams' || tabId === 'courses');
};


type TrainingSubtab = 'training' | 'reviews' | 'exams' | 'courses';
const isTrainingSubtab = (value: string | null): value is TrainingSubtab =>
  value === 'training' || value === 'reviews' || value === 'exams' || value === 'courses';

export const resolveProfileTabs = (
  params: URLSearchParams, portalSection: StudentProfilePortalSection, pathname: string,
): { activeTab: string; trainingSubtab: TrainingSubtab } => {
  const tab = params.get('tab');
  const subtab = params.get('subtab');
  const trainingSubtab = isTrainingSubtab(subtab) ? subtab
    : isTrainingSubtab(tab) ? tab : 'training';
  if (portalSection === 'documents') return { activeTab: 'documents', trainingSubtab: 'training' };
  if (portalSection === 'training') return { activeTab: pilotFilePrimaryTab(tab), trainingSubtab };
  const activeTab = tab === 'reviews' ? 'training'
    : tab || (isTrainingSubtab(subtab) || pathname.startsWith('/training') ? 'training' : 'profile');
  return { activeTab, trainingSubtab: activeTab === 'training' ? trainingSubtab : 'training' };
};

export const profileTabParams = (
  params: URLSearchParams, tabId: string, portalSection: StudentProfilePortalSection,
): URLSearchParams => {
  const next = new URLSearchParams(params);
  // These links target a particular record, not the newly selected tab.
  for (const key of ['reviewId', 'recordId', 'lessonId', 'licenceId']) next.delete(key);
  if (next.get('action') === 'review-licence') next.delete('action');
  if (tabId === 'training' || tabId === 'reviews'
      || (portalSection === 'training' && isTrainingSubtab(tabId))) {
    next.set('tab', 'training');
    next.set('subtab', tabId);
  } else {
    next.set('tab', tabId);
    next.delete('subtab');
  }
  return next;
};
