import { PhoneInput } from '../common/PhoneNumber';
import { formatPhoneNumber } from '../../utils/phoneNumbers';
import { StudentInfoDialog } from './StudentInfoDialog';
import { endorsementDisplayName } from '../../utils/pilotStatus';
import { endorsementAuthority, relevantEndorsements } from '../../utils/endorsementVisibility';
import { SearchableSelect } from '../common/SearchableSelect';
import { SearchableSuggestionInput } from '../common/SearchableSuggestionInput';
import React, { useEffect, useState, useRef, useId } from 'react';
import { User, Phone, Save, Loader2, Shield, FileText, KeyRound, ShieldOff, Plus } from 'lucide-react';
import { Student, Endorsement, Licence } from '../../types';
import toast from 'react-hot-toast';
import { useAircraft } from '../../hooks/useAircraft';
import { useTrainingSettings } from '../../hooks/useTrainingSettings';
import { availableCredentialOptions, hasCredentialType } from '../../utils/credentialDropdowns';
import { credentialDraftId, type MemberCredentials } from '../../utils/memberCredentialChanges';

interface StudentFormProps {
  isOpen: boolean;
  onClose: () => void;
  onSubmit: (student: Omit<Student, 'id'>, original: MemberCredentials) => Promise<void>;
  student?: Student;
  isEdit?: boolean;
  canEditEmail?: boolean;
  canManageCredentials: boolean;
  onAddOwnLicence?: () => void;
  onSendPasswordReset?: (student: Student) => Promise<boolean>;
  passwordResetting?: boolean;
  mfaStatus?: {
    checked: boolean;
    hasMfa: boolean;
    factorCount: number;
    verifiedFactorCount: number;
  };
  mfaStatusLoading?: boolean;
  mfaResetting?: boolean;
  onCheckMfaStatus?: (student: Student) => Promise<void>;
  onResetMfa?: (student: Student) => Promise<boolean>;
  additionalSections?: React.ReactNode;
}

const buildFormData = (student?: Student) => ({
  email: student?.email || '',
  name: student?.name || '',
  mobilePhone: formatPhoneNumber(student?.mobilePhone),
  homePhone: formatPhoneNumber(student?.homePhone),
  workPhone: formatPhoneNumber(student?.workPhone),
  address: student?.address || '',
  preferredAircraftId: student?.preferredAircraftId || '',
  raausId: student?.raausId || '',
  casaId: student?.casaId || '',
  dateOfBirth: student?.dateOfBirth?.toISOString().split('T')[0] || '',
  medicalType: student?.medicalType || '',
  medicalExpiry: student?.medicalExpiry?.toISOString().split('T')[0] || '',
  membershipExpiry: student?.licenceExpiry?.toISOString().split('T')[0] || '',
  lastRaausBfrDate: (student?.lastRaausBfrDate || student?.lastFlightReview)?.toISOString().split('T')[0] || '',
  lastCasaAfrDate: student?.lastCasaAfrDate?.toISOString().split('T')[0] || '',
  occupation: student?.occupation || '',
  alternatePhone: formatPhoneNumber(student?.alternatePhone),
  emergencyContact: {
    name: student?.emergencyContact?.name || '',
    phone: formatPhoneNumber(student?.emergencyContact?.phone),
    relationship: student?.emergencyContact?.relationship || ''
  },
  endorsements: student?.endorsements || [],
  licences: student?.licences || []
});

export const StudentForm: React.FC<StudentFormProps> = ({
  isOpen,
  onClose,
  onSubmit,
  student,
  isEdit = false,
  canEditEmail = true,
  canManageCredentials,
  onAddOwnLicence,
  onSendPasswordReset,
  passwordResetting = false,
  mfaStatus,
  mfaStatusLoading = false,
  mfaResetting = false,
  onCheckMfaStatus,
  onResetMfa,
  additionalSections,
}) => {
  const fieldPrefix = useId();
  const [formData, setFormData] = useState(buildFormData(student));
  const { aircraft } = useAircraft();
  const { settings: trainingSettings } = useTrainingSettings();

  const editingId = useRef<string | null>(null);
  const originalCredentials = useRef<MemberCredentials>({
    endorsements: student?.endorsements ?? [],
    licences: student?.licences ?? [],
  });
  useEffect(() => {
    if (!isOpen) { editingId.current = null; return; }
    const nextId = student?.id || 'new';
    // Contact linking refreshes the profile; preserve unsaved edits in this session.
    if (editingId.current === nextId) return;
    editingId.current = nextId;
    const initial = buildFormData(student);
    originalCredentials.current = { endorsements: initial.endorsements, licences: initial.licences };
    setFormData(initial);
  }, [student, isOpen]);

  useEffect(() => {
    if (!isOpen || !isEdit || !student || !onCheckMfaStatus) return;
    void onCheckMfaStatus(student);
  }, [isOpen, isEdit, student, onCheckMfaStatus]);

  const [newEndorsement, setNewEndorsement] = useState({
    type: '',
    dateObtained: '',
    expiryDate: '',
    isActive: true
  });

  const availableEndorsementTypes = availableCredentialOptions(
    relevantEndorsements(trainingSettings.endorsementTypes, formData.licences),
    formData.endorsements,
  );
  const availableLicenceTypes = availableCredentialOptions(
    trainingSettings.licenceTypes,
    formData.licences,
  );
  const [newLicence, setNewLicence] = useState({
    type: '',
    licenceNumber: '',
    dateObtained: '',
    expiryDate: '',
    issuingAuthority: '',
  });

  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (isSubmitting) return;

    if (!formData.name || !formData.email) {
      toast.error('Name and email are required');
      return;
    }

    if (formData.email && !/\S+@\S+\.\S+/.test(formData.email)) {
      toast.error('Please enter a valid email address');
      return;
    }

    const studentData: Omit<Student, 'id'> = {
      ...formData,
      role: 'student' as const,
      mobilePhone: formData.mobilePhone || undefined,
      homePhone: formData.homePhone || undefined,
      workPhone: formData.workPhone || undefined,
      address: formData.address || undefined,
      preferredAircraftId: formData.preferredAircraftId || undefined,
      dateOfBirth: formData.dateOfBirth ? new Date(formData.dateOfBirth) : undefined,
      medicalExpiry: formData.medicalExpiry ? new Date(formData.medicalExpiry) : undefined,
      licenceExpiry: formData.membershipExpiry ? new Date(formData.membershipExpiry) : undefined,
      lastRaausBfrDate: formData.lastRaausBfrDate ? new Date(formData.lastRaausBfrDate) : undefined,
      lastCasaAfrDate: formData.lastCasaAfrDate ? new Date(formData.lastCasaAfrDate) : undefined,
      lastFlightReview: formData.lastRaausBfrDate ? new Date(formData.lastRaausBfrDate) : undefined,
      occupation: formData.occupation || undefined,
      alternatePhone: formData.alternatePhone || undefined,
      // Keep the empty object on edits so the update layer can distinguish a
      // deliberate clear from a field that was never supplied.
      emergencyContact: formData.emergencyContact
    };

    try {
      setIsSubmitting(true);
      await onSubmit(studentData, originalCredentials.current);
      onClose();
    } catch (error) {
      console.error('Error saving student:', error);
    } finally {
      setIsSubmitting(false);
    }
  };

  const addEndorsement = () => {
    if (!newEndorsement.type.trim()) {
      toast.error('Please select or enter an endorsement type');
      return;
    }

    if (hasCredentialType(formData.endorsements, newEndorsement.type)) {
      toast.error('That endorsement is already recorded for this member');
      return;
    }

    const endorsement: Endorsement = {
      id: credentialDraftId(),
      type: newEndorsement.type,
      dateObtained: newEndorsement.dateObtained ? new Date(newEndorsement.dateObtained) : undefined,
      expiryDate: newEndorsement.expiryDate ? new Date(newEndorsement.expiryDate) : undefined,
      instructorId: '',
      isActive: true
    };

    setFormData(prev => ({
      ...prev,
      endorsements: [...prev.endorsements, endorsement]
    }));

    setNewEndorsement({
      type: '',
      dateObtained: '',
      expiryDate: '',
      isActive: true
    });

    toast.success('Endorsement added');
  };

  const removeEndorsement = (endorsementId: string) => {
    setFormData(prev => ({
      ...prev,
      endorsements: prev.endorsements.filter(e => e.id !== endorsementId)
    }));
    toast.success('Endorsement removed');
  };

  const addLicence = () => {
    if (!newLicence.type.trim()) {
      toast.error('Please select a licence type');
      return;
    }
    if (hasCredentialType(formData.licences, newLicence.type)) {
      toast.error('That licence is already recorded for this member');
      return;
    }
    const licence: Licence = {
      id: credentialDraftId(),
      type: newLicence.type.trim(),
      ...(!isEdit && {
        licenceNumber: newLicence.licenceNumber.trim() || undefined,
        issuingAuthority: newLicence.issuingAuthority.trim() || undefined,
      }),
      dateObtained: newLicence.dateObtained ? new Date(newLicence.dateObtained) : undefined,
      expiryDate: newLicence.expiryDate ? new Date(newLicence.expiryDate) : undefined,
      isActive: true,
      verificationStatus: 'verified',
    };
    setFormData(prev => ({ ...prev, licences: [...prev.licences, licence] }));
    setNewLicence({ type: '', licenceNumber: '', dateObtained: '', expiryDate: '', issuingAuthority: '' });
    toast.success('Licence added');
  };

  const removeLicence = (licenceId: string) => {
    setFormData(prev => ({ ...prev, licences: prev.licences.filter(item => item.id !== licenceId) }));
  };

  const approveLicence = (licenceId: string) => {
    setFormData(prev => ({
      ...prev,
      licences: prev.licences.map(item => item.id === licenceId ? {
        ...item,
        verificationStatus: 'verified',
        isActive: true,
        rejectionReason: null,
      } : item),
    }));
  };

  const rejectLicence = (licenceId: string) => {
    const reason = window.prompt('Add a short reason the member can see:', '')?.trim();
    if (reason === undefined) return;
    setFormData(prev => ({
      ...prev,
      licences: prev.licences.map(item => item.id === licenceId ? {
        ...item,
        verificationStatus: 'rejected',
        isActive: false,
        rejectionReason: reason || 'Licence evidence could not be verified.',
      } : item),
    }));
  };

  if (!isOpen) return null;

  const sections = [
    { id: 'personal', label: 'Personal details' },
    { id: 'contact', label: 'Contact details' },
    { id: 'emergency', label: 'Emergency contact' },
    { id: 'aviation', label: 'Aviation details' },
    { id: 'licences', label: 'Pilot licences' },
    { id: 'endorsements', label: 'Endorsements' },
    ...(isEdit && student && (onSendPasswordReset || onCheckMfaStatus || onResetMfa) ? [{ id: 'access', label: 'Account access' }] : []),
    ...(additionalSections ? [{ id: 'xero', label: 'Xero contact' }] : []),
  ];

  return (
    <StudentInfoDialog title={isEdit ? 'Edit Student Information' : 'Add New Student'}
      name={student?.name} sections={sections} onClose={onClose} onSubmit={handleSubmit} busy={isSubmitting}
      footer={<>
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="px-6 py-2 text-gray-700 bg-gray-100 hover:bg-gray-200 rounded-lg transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="flex items-center space-x-2 px-6 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>{isEdit ? 'Updating...' : 'Adding...'}</span>
                </>
              ) : (
                <>
                  <Save className="h-4 w-4" />
                  <span>{isEdit ? 'Save Details' : 'Add User'}</span>
                </>
              )}
            </button>
      </>}>
      <fieldset disabled={isSubmitting} className="min-w-0 space-y-5 border-0 p-0">
          {/* Personal Details */}
          <section data-student-section="personal">
            <h3 className="text-lg font-medium text-gray-900 mb-4 flex items-center">
              <User className="h-5 w-5 mr-2" />
              Personal Details
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor={`${fieldPrefix}-field-1`} className="block text-sm font-medium text-gray-700 mb-2">
                  Full Name *
                </label>
                <input id={`${fieldPrefix}-field-1`}
                  type="text"
                  value={formData.name}
                  onChange={(e) => setFormData(prev => ({ ...prev, name: e.target.value }))}
                  className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                  required
                />
              </div>

              <div>
                <label htmlFor={`${fieldPrefix}-field-2`} className="block text-sm font-medium text-gray-700 mb-2">
                  Email Address *
                </label>
                <input id={`${fieldPrefix}-field-2`}
                  type="email"
                  value={formData.email}
                  onChange={(e) => setFormData(prev => ({ ...prev, email: e.target.value }))}
                  disabled={isEdit && !canEditEmail}
                  className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:bg-gray-100 disabled:text-gray-500"
                  required
                />
                {isEdit && canEditEmail && (
                  <p className="mt-1 text-xs text-amber-700">
                    Saving a new address emails a verification link to that address. The current login email stays active until the new address is verified.
                  </p>
                )}
                {isEdit && !canEditEmail && (
                  <p className="mt-1 text-xs text-gray-500">
                    Only admins can change a member's login email.
                  </p>
                )}
              </div>

              <div>
                <label htmlFor={`${fieldPrefix}-field-3`} className="block text-sm font-medium text-gray-700 mb-2">
                  Date of birth
                </label>
                <input id={`${fieldPrefix}-field-3`}
                  type="date"
                  value={formData.dateOfBirth}
                  onChange={(e) => setFormData(prev => ({ ...prev, dateOfBirth: e.target.value }))}
                  className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div>
                <label htmlFor={`${fieldPrefix}-field-4`} className="block text-sm font-medium text-gray-700 mb-2">
                  Preferred Aircraft
                </label>
                <SearchableSelect id={`${fieldPrefix}-field-4`}
                  value={formData.preferredAircraftId}
                  onChange={(e) => setFormData(prev => ({ ...prev, preferredAircraftId: e.target.value }))}
                  className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                >
                  <option value="">Use first available aircraft</option>
                  {formData.preferredAircraftId && !aircraft.some(a => a.id === formData.preferredAircraftId) && <option value={formData.preferredAircraftId}>Saved aircraft (unavailable)</option>}
                  {aircraft.filter(a => !a.isArchived || a.id === formData.preferredAircraftId).map(a => (
                    <option key={a.id} value={a.id}>{a.registration} - {a.make} {a.model}{a.isArchived ? " (archived)" : ""}</option>
                  ))}
                </SearchableSelect>
              </div>
            </div>
          </section>

          {/* Contact Details */}
          <section data-student-section="contact">
            <h3 className="text-lg font-medium text-gray-900 mb-4 flex items-center">
              <Phone className="h-5 w-5 mr-2" />
              Contact Details
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
              <div>
                <label htmlFor={`${fieldPrefix}-field-5`} className="block text-sm font-medium text-gray-700 mb-2">
                  Mobile
                </label>
                <PhoneInput id={`${fieldPrefix}-field-5`}
                  value={formData.mobilePhone}
                  onValueChange={value => setFormData(prev => ({ ...prev, mobilePhone: value }))}
                  className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                  placeholder="0400 123 456"
                />
              </div>

              <div>
                <label htmlFor={`${fieldPrefix}-field-6`} className="block text-sm font-medium text-gray-700 mb-2">
                  Home Number
                </label>
                <PhoneInput id={`${fieldPrefix}-field-6`}
                  value={formData.homePhone}
                  onValueChange={value => setFormData(prev => ({ ...prev, homePhone: value }))}
                  className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div>
                <label htmlFor={`${fieldPrefix}-field-7`} className="block text-sm font-medium text-gray-700 mb-2">
                  Work Number
                </label>
                <PhoneInput id={`${fieldPrefix}-field-7`}
                  value={formData.workPhone}
                  onValueChange={value => setFormData(prev => ({ ...prev, workPhone: value }))}
                  className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
            </div>
            <div className="mt-4">
              <label htmlFor={`${fieldPrefix}-field-8`} className="block text-sm font-medium text-gray-700 mb-2">
                Address
              </label>
              <textarea id={`${fieldPrefix}-field-8`}
                value={formData.address}
                onChange={(e) => setFormData(prev => ({ ...prev, address: e.target.value }))}
                rows={3}
                className="w-full resize-none px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
          </section>

          {/* Emergency Contact */}
          <section data-student-section="emergency">
            <h3 className="text-lg font-medium text-gray-900 mb-4 flex items-center">
              <Shield className="h-5 w-5 mr-2" />
              Emergency Contact
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
              <div>
                <label htmlFor={`${fieldPrefix}-field-9`} className="block text-sm font-medium text-gray-700 mb-2">
                  Contact Name
                </label>
                <input id={`${fieldPrefix}-field-9`}
                  type="text"
                  value={formData.emergencyContact.name}
                  onChange={(e) => setFormData(prev => ({
                    ...prev,
                    emergencyContact: { ...prev.emergencyContact, name: e.target.value }
                  }))}
                  className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div>
                <label htmlFor={`${fieldPrefix}-field-10`} className="block text-sm font-medium text-gray-700 mb-2">
                  Contact Phone
                </label>
                <PhoneInput id={`${fieldPrefix}-field-10`}
                  value={formData.emergencyContact.phone}
                  onValueChange={value => setFormData(prev => ({
                    ...prev,
                    emergencyContact: { ...prev.emergencyContact, phone: value }
                  }))}
                  className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div>
                <label htmlFor={`${fieldPrefix}-field-11`} className="block text-sm font-medium text-gray-700 mb-2">
                  Relationship
                </label>
                <SearchableSuggestionInput id={`${fieldPrefix}-field-11`}
                  value={formData.emergencyContact.relationship}
                  options={['Spouse', 'Partner', 'Wife', 'Husband', 'Parent', 'Child', 'Sibling', 'Friend', 'Other']}
                  onValueChange={(relationship) => setFormData(prev => ({
                    ...prev,
                    emergencyContact: { ...prev.emergencyContact, relationship }
                  }))}
                  placeholder="Select or enter relationship"
                  className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
            </div>
          </section>

          {/* Aviation Details */}
          <section data-student-section="aviation">
            <h3 className="text-lg font-medium text-gray-900 mb-4 flex items-center">
              <FileText className="h-5 w-5 mr-2" />
              Aviation Details
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor={`${fieldPrefix}-field-12`} className="block text-sm font-medium text-gray-700 mb-2">
                  RAAus Membership Number
                </label>
                <input id={`${fieldPrefix}-field-12`}
                  type="text"
                  value={formData.raausId}
                  onChange={(e) => setFormData(prev => ({ ...prev, raausId: e.target.value }))}
                  className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                  placeholder="RAAus membership number"
                />
              </div>

              <div>
                <label htmlFor={`${fieldPrefix}-field-13`} className="block text-sm font-medium text-gray-700 mb-2">
                  RAAus Membership Expiry
                </label>
                <input id={`${fieldPrefix}-field-13`}
                  type="date"
                  value={formData.membershipExpiry}
                  onChange={(e) => setFormData(prev => ({ ...prev, membershipExpiry: e.target.value }))}
                  className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div>
                <label htmlFor={`${fieldPrefix}-field-14`} className="block text-sm font-medium text-gray-700 mb-2">
                  CASA ARN
                </label>
                <input id={`${fieldPrefix}-field-14`}
                  type="text"
                  value={formData.casaId}
                  onChange={(e) => setFormData(prev => ({ ...prev, casaId: e.target.value }))}
                  className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                  placeholder="CASA ARN"
                />
              </div>

              <div>
                <label htmlFor={`${fieldPrefix}-field-15`} className="block text-sm font-medium text-gray-700 mb-2">
                  Last RAAus BFR date
                </label>
                <input id={`${fieldPrefix}-field-15`}
                  type="date"
                  max={new Date().toISOString().split('T')[0]}
                  value={formData.lastRaausBfrDate}
                  onChange={(e) => setFormData(prev => ({ ...prev, lastRaausBfrDate: e.target.value }))}
                  className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
                <p className="mt-1 text-xs text-gray-500">RAAus reviews renew this date only.</p>
              </div>

              <div>
                <label htmlFor={`${fieldPrefix}-field-16`} className="block text-sm font-medium text-gray-700 mb-2">
                  Last CASA AFR date
                </label>
                <input id={`${fieldPrefix}-field-16`}
                  type="date"
                  max={new Date().toISOString().split('T')[0]}
                  value={formData.lastCasaAfrDate}
                  onChange={(e) => setFormData(prev => ({ ...prev, lastCasaAfrDate: e.target.value }))}
                  className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
                <p className="mt-1 text-xs text-gray-500">CASA AFR completion also renews the RAAus BFR date.</p>
              </div>

              <p className="col-span-full text-sm text-slate-500">Manage certificates and declarations in the member file’s Medicals &amp; declarations section after saving the member.</p>
            </div>
          </section>

          <section data-student-section="licences">
            <h3 className="mb-2 flex items-center text-lg font-medium text-gray-900">
              <Shield className="mr-2 h-5 w-5 text-emerald-600" />
              Pilot Licences
            </h3>
            {canManageCredentials && <p className="mb-4 text-sm text-gray-600">
              An active, current licence grants Pilot status. Only verified licences should be added here.
            </p>}
            {!canManageCredentials && onAddOwnLicence && (
              <button
                type="button"
                onClick={onAddOwnLicence}
                className="mb-4 inline-flex min-h-11 items-center gap-2 rounded-md bg-emerald-600 px-3 py-2 text-sm font-semibold text-white hover:bg-emerald-700"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                Add licence
              </button>
            )}
            {canManageCredentials && <div className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 p-4">
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <label className="block">
                  <span className="mb-1 block text-xs text-gray-600">Licence type</span>
                  <SearchableSuggestionInput options={availableLicenceTypes} value={newLicence.type} onValueChange={type => setNewLicence(prev => ({ ...prev, type }))} className="w-full rounded-md border border-gray-300 px-3 py-2 focus:outline-none focus:ring-2 focus:ring-emerald-500" placeholder="Select or enter licence" />
                </label>
                {!isEdit && <label className="block"><span className="mb-1 block text-xs text-gray-600">Licence number</span><input value={newLicence.licenceNumber} onChange={event => setNewLicence(prev => ({ ...prev, licenceNumber: event.target.value }))} className="w-full rounded-md border border-gray-300 px-3 py-2" /></label>}
                <label className="block"><span className="mb-1 block text-xs text-gray-600">Issued</span><input type="date" value={newLicence.dateObtained} onChange={event => setNewLicence(prev => ({ ...prev, dateObtained: event.target.value }))} className="w-full rounded-md border border-gray-300 px-3 py-2" /></label>
                <label className="block"><span className="mb-1 block text-xs text-gray-600">Expiry (optional)</span><input type="date" value={newLicence.expiryDate} onChange={event => setNewLicence(prev => ({ ...prev, expiryDate: event.target.value }))} className="w-full rounded-md border border-gray-300 px-3 py-2" /></label>
                {!isEdit && <label className="block"><span className="mb-1 block text-xs text-gray-600">Issuing authority</span><input value={newLicence.issuingAuthority} onChange={event => setNewLicence(prev => ({ ...prev, issuingAuthority: event.target.value }))} className="w-full rounded-md border border-gray-300 px-3 py-2" placeholder="RAAus or CASA" /></label>}
                <div className="flex items-end"><button type="button" onClick={addLicence} className="w-full rounded-md bg-emerald-600 px-3 py-2 font-medium text-white hover:bg-emerald-700">Add licence</button></div>
              </div>
            </div>}
            <div className="space-y-2">
              {formData.licences.map(licence => {
                const status = licence.verificationStatus || 'verified';
                return (
                  <div key={licence.id} className="flex flex-col gap-2 rounded-lg border border-emerald-200 bg-white p-3 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-sm font-semibold text-gray-900">{licence.type}</p>
                        <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${status === 'verified' ? 'bg-green-100 text-green-700' : status === 'pending' ? 'bg-amber-100 text-amber-800' : 'bg-red-100 text-red-700'}`}>
                          {status === 'verified' ? 'Verified' : status === 'pending' ? 'Pending review' : 'Not approved'}
                        </span>
                      </div>
                      <p className="text-xs text-gray-600">{licence.licenceNumber ? `No. ${licence.licenceNumber} | ` : ''}{licence.dateObtained ? `Issued ${licence.dateObtained.toLocaleDateString()}` : 'Issue date not recorded'}{licence.expiryDate ? ` | Expires ${licence.expiryDate.toLocaleDateString()}` : ''}</p>
                      {status === 'rejected' && licence.rejectionReason && <p className="mt-1 text-xs text-red-700">Review note: {licence.rejectionReason}</p>}
                    </div>
                    {canManageCredentials && <div className="flex flex-wrap items-center gap-2">
                      {status === 'pending' && <button type="button" onClick={() => approveLicence(licence.id)} className="rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white">Approve</button>}
                      {status === 'pending' && <button type="button" onClick={() => rejectLicence(licence.id)} className="rounded-md border border-red-200 px-3 py-1.5 text-xs font-semibold text-red-700">Reject</button>}
                      <button type="button" onClick={() => removeLicence(licence.id)} className="text-sm font-medium text-red-600 hover:text-red-800">Remove</button>
                    </div>}
                  </div>
                );
              })}
              {formData.licences.length === 0 && <p className="text-sm text-gray-500">No pilot licences recorded.</p>}
            </div>
          </section>

          {/* Endorsements */}
          <section data-student-section="endorsements">
            <h3 className="text-lg font-medium text-gray-900 mb-4">
              Endorsements
            </h3>

            {/* Add New Endorsement */}
            <div className="bg-gray-50 p-4 rounded-lg mb-4">
              <h4 className="text-sm font-medium text-gray-700 mb-3">Add Endorsement</h4>

              <p className="mb-3 text-sm text-gray-600">
                Add the endorsements this member currently holds. This list is managed in Training / Syllabus Settings.
              </p>
              <div className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label htmlFor={`${fieldPrefix}-field-17`} className="block text-xs text-gray-600 mb-1">Type</label>
                      <SearchableSelect id={`${fieldPrefix}-field-17`} value={newEndorsement.type} onChange={event => setNewEndorsement(prev => ({ ...prev, type: event.target.value }))} className="w-full px-3 py-2 border border-gray-300 rounded-md">
                        <option value="">Select endorsement</option>
                        {(['RAAus', 'CASA'] as const).map(authority => <optgroup key={authority} label={authority}>{availableEndorsementTypes.filter(type => endorsementAuthority(type) === authority).map(type => <option key={type} value={type}>{endorsementDisplayName(type)}</option>)}</optgroup>)}
                      </SearchableSelect>
                    </div>
                    <div>
                      <label htmlFor={`${fieldPrefix}-field-18`} className="block text-xs text-gray-600 mb-1">Issue date (optional)</label>
                      <input id={`${fieldPrefix}-field-18`}
                        type="date"
                        value={newEndorsement.dateObtained}
                        onChange={(e) => setNewEndorsement(prev => ({ ...prev, dateObtained: e.target.value }))}
                        className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label htmlFor={`${fieldPrefix}-field-19`} className="block text-xs text-gray-600 mb-1">Expiry (Optional)</label>
                      <input id={`${fieldPrefix}-field-19`}
                        type="date"
                        value={newEndorsement.expiryDate}
                        onChange={(e) => setNewEndorsement(prev => ({ ...prev, expiryDate: e.target.value }))}
                        className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                      />
                    </div>
                    <div className="flex items-end">
                      <button
                        type="button"
                        onClick={addEndorsement}
                        className="w-full px-3 py-2 bg-blue-600 text-white rounded-md hover:bg-blue-700 transition-colors"
                      >
                        Add
                      </button>
                    </div>
                  </div>
                </div>
            </div>

            {/* Current Endorsements */}
            {formData.endorsements.length > 0 && (
              <div className="space-y-2">
                <h4 className="text-sm font-medium text-gray-700">Current Endorsements</h4>
                {formData.endorsements.map(endorsement => (
                  <div key={endorsement.id} className="flex flex-wrap items-center justify-between gap-3 p-3 bg-blue-50 border border-blue-200 rounded-lg">
                    <div>
                      <span className="text-sm font-medium text-blue-900">
                        {endorsementDisplayName(endorsement.type)}
                      </span>
                      <span className="text-xs text-blue-700 ml-2">
                        {endorsement.dateObtained ? `Issued: ${endorsement.dateObtained.toLocaleDateString()}` : 'Issue date not recorded'}
                        {endorsement.expiryDate && ` | Expires: ${endorsement.expiryDate.toLocaleDateString()}`}
                      </span>
                    </div>
                    {(canManageCredentials || !originalCredentials.current.endorsements.some(item => item.id === endorsement.id)) && <button
                      type="button"
                      onClick={() => removeEndorsement(endorsement.id)}
                      className="text-red-600 hover:text-red-800 text-sm"
                    >
                      Remove
                    </button>}
                  </div>
                ))}
              </div>
            )}
          </section>

          {isEdit && student && (onSendPasswordReset || onCheckMfaStatus || onResetMfa) && (
            <section data-student-section="access">
              <h3 className="mb-4 flex items-center text-lg font-medium text-gray-900">
                <KeyRound className="mr-2 h-5 w-5" />
                Account Access
              </h3>
              <div className="space-y-3">
                {onSendPasswordReset && (
                  <div className="flex flex-col gap-4 rounded-lg border border-amber-200 bg-amber-50 p-4 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <p className="text-sm font-semibold text-amber-950">Reset portal password</p>
                      <p className="mt-1 text-sm leading-5 text-amber-800">
                        Sends a secure reset email to {student.email}. Their current password remains active until they choose a new one.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void onSendPasswordReset(student)}
                      disabled={passwordResetting}
                      className="inline-flex shrink-0 items-center justify-center gap-2 rounded-lg border border-amber-300 bg-white px-4 py-2 text-sm font-semibold text-amber-900 hover:bg-amber-100 disabled:cursor-wait disabled:opacity-60"
                    >
                      {passwordResetting ? <Loader2 className="h-4 w-4 animate-spin" /> : <KeyRound className="h-4 w-4" />}
                      {passwordResetting ? 'Sending…' : 'Send reset email'}
                    </button>
                  </div>
                )}

                {(onCheckMfaStatus || onResetMfa) && (
                  <div className={`flex flex-col gap-4 rounded-lg border p-4 sm:flex-row sm:items-center sm:justify-between ${
                    mfaStatus?.hasMfa
                      ? 'border-red-200 bg-red-50'
                      : 'border-slate-200 bg-slate-50'
                  }`}>
                    <div>
                      <p className={`text-sm font-semibold ${mfaStatus?.hasMfa ? 'text-red-950' : 'text-slate-950'}`}>
                        Two-factor authentication
                      </p>
                      <p className={`mt-1 text-sm leading-5 ${mfaStatus?.hasMfa ? 'text-red-800' : 'text-slate-700'}`}>
                        {mfaStatusLoading
                          ? 'Checking whether this member has 2FA set up...'
                          : mfaStatus?.hasMfa
                          ? `${mfaStatus.verifiedFactorCount || mfaStatus.factorCount} active 2FA factor${(mfaStatus.verifiedFactorCount || mfaStatus.factorCount) === 1 ? '' : 's'} found. Reset only after confirming the member's identity.`
                          : mfaStatus?.checked
                          ? 'No 2FA setup is currently recorded for this member.'
                          : 'Check the member account before resetting 2FA.'}
                      </p>
                    </div>
                    {mfaStatusLoading ? (
                      <div className="inline-flex shrink-0 items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700">
                        <Loader2 className="h-4 w-4 animate-spin" />
                        Checking
                      </div>
                    ) : mfaStatus?.hasMfa && onResetMfa ? (
                      <button
                        type="button"
                        onClick={() => void onResetMfa(student)}
                        disabled={mfaResetting}
                        className="inline-flex shrink-0 items-center justify-center gap-2 rounded-lg border border-red-300 bg-white px-4 py-2 text-sm font-semibold text-red-800 hover:bg-red-100 disabled:cursor-wait disabled:opacity-60"
                      >
                        {mfaResetting ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldOff className="h-4 w-4" />}
                        {mfaResetting ? 'Resetting...' : 'Reset 2FA'}
                      </button>
                    ) : (
                      <div className="inline-flex shrink-0 items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700">
                        <Shield className="h-4 w-4" />
                        2FA clear
                      </div>
                    )}
                  </div>
                )}
              </div>
            </section>
          )}

          {additionalSections && <section data-student-section="xero">{additionalSections}</section>}
      </fieldset>
    </StudentInfoDialog>
  );
};
