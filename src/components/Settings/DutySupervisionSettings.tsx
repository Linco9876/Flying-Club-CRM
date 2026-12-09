import { PortalSectionLoader } from '../Layout/PortalSectionLoader';
import { loadBatchedQuery } from '../../utils/trainingRecordQueries';
import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, MapPin, Plus, ShieldCheck, Users } from 'lucide-react';
import toast from 'react-hot-toast';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../context/AuthContext';
import { requiresAutomaticInstructorSupervision } from '../../utils/supervisionRoles';
import { getOrganisationLocationValidationError } from '../../utils/organisationLocationRules';
import { SettingsLoadError } from './SettingsLoadError';

type StaffRow = { id: string; name: string; email: string; roles: string[] };
type RequirementDraft = { enabled: boolean; locations: string; preflightMinutes: number; postflightMinutes: number; notes: string };
type AuthorisationDraft = { enabled: boolean; priority: number; locations: string; maximumConcurrent: number; remoteAllowed: boolean; qualificationExpiresOn: string; notes: string };
type DutyClockLocationDraft = { key: string; id?: string; name: string; address: string; latitude: number; longitude: number; radiusMetres: number; isPrimary: boolean; isActive: boolean };

const LocationCoveragePicker: React.FC<{
  value: string;
  locations: DutyClockLocationDraft[];
  disabled: boolean;
  onChange: (value: string) => void;
}> = ({ value, locations, disabled, onChange }) => {
  const selected = value.split(',').map((item) => item.trim()).filter(Boolean);
  const toggle = (name: string, checked: boolean) => {
    const next = checked
      ? Array.from(new Set([...selected, name]))
      : selected.filter((item) => item !== name);
    onChange(next.join(', '));
  };

  return (
    <fieldset className="sm:col-span-2">
      <legend className="text-xs font-bold uppercase tracking-wide text-gray-500">
        <MapPin className="mr-1 inline h-3.5 w-3.5" />
        Locations
      </legend>
      <div className="mt-1.5 flex flex-wrap gap-2 rounded-lg border border-gray-200 bg-gray-50 p-2.5">
        <label className="inline-flex items-center gap-1.5 rounded-md bg-white px-2 py-1 text-xs font-semibold text-gray-700">
          <input
            type="checkbox"
            checked={selected.length === 0}
            onChange={() => onChange('')}
            disabled={disabled}
          />
          All active locations
        </label>
        {locations.filter((location) => location.isActive).map((location) => (
          <label key={location.key} className="inline-flex items-center gap-1.5 rounded-md bg-white px-2 py-1 text-xs font-semibold text-gray-700">
            <input
              type="checkbox"
              checked={selected.includes(location.name)}
              onChange={(event) => toggle(location.name, event.target.checked)}
              disabled={disabled}
            />
            {location.name}
          </label>
        ))}
      </div>
    </fieldset>
  );
};

export const DutySupervisionSettings: React.FC<{ canEdit?: boolean; onFormChange?: () => void }> = ({ canEdit = false, onFormChange }) => {
  const { user } = useAuth();
  const [staff, setStaff] = useState<StaffRow[]>([]);
  const [requirements, setRequirements] = useState<Record<string, RequirementDraft>>({});
  const [authorisations, setAuthorisations] = useState<Record<string, AuthorisationDraft>>({});
  const [clockLocations, setClockLocations] = useState<DutyClockLocationDraft[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = React.useCallback(async () => {
    setLoading(true);
    try {
      const [{ data: roleRows, error: roleError }, { data: requirementRows, error: requirementError }, { data: authorisationRows, error: authorisationError }, { data: clockLocationRows, error: clockLocationError }] = await Promise.all([
        supabase.from('user_roles').select('user_id,role').in('role', ['admin', 'cfi', 'senior_instructor', 'instructor']),
        supabase.from('instructor_supervision_requirements').select('*'),
        supabase.from('senior_instructor_authorisations').select('*'),
        supabase.from('duty_clock_locations').select('*').order('is_primary', { ascending: false }).order('name'),
      ]);
      if (roleError) throw roleError;
      if (requirementError) throw requirementError;
      if (authorisationError) throw authorisationError;
      if (clockLocationError) throw clockLocationError;
      const ids = Array.from(new Set((roleRows || []).map(row => row.user_id)));
      const { data: users, error: usersError } = ids.length
        ? await loadBatchedQuery(ids, (batchIds, from, to) => supabase.from('users').select('id,name,email').in('id', batchIds).eq('is_active', true).order('name').range(from, to))
        : { data: [] as Array<{ id: string; name: string; email: string }>, error: null };
      if (usersError) throw usersError;
      const rolesByUser = new Map<string, string[]>();
      (roleRows || []).forEach(row => rolesByUser.set(row.user_id, [...(rolesByUser.get(row.user_id) || []), row.role]));
      setStaff((users || []).map(row => ({ ...row, roles: rolesByUser.get(row.id) || [] })));
      setRequirements(Object.fromEntries((users || []).map(row => {
        const saved = (requirementRows || []).find(value => value.instructor_id === row.id);
        const automatic = requiresAutomaticInstructorSupervision(rolesByUser.get(row.id) || []);
        return [row.id, {
          enabled: automatic || Boolean(saved?.supervision_required),
          locations: (saved?.locations || []).join(', '),
          preflightMinutes: Number(saved?.preflight_minutes ?? 30),
          postflightMinutes: Number(saved?.postflight_minutes ?? 30),
          notes: saved?.notes || '',
        }];
      })));
      setAuthorisations(Object.fromEntries((users || []).map((row, index) => {
        const saved = (authorisationRows || []).find(value => value.instructor_id === row.id);
        return [row.id, {
          enabled: Boolean(saved?.is_active),
          priority: Number(saved?.priority ?? index + 1),
          locations: (saved?.locations || []).join(', '),
          maximumConcurrent: Number(saved?.maximum_concurrent ?? 1),
          remoteAllowed: Boolean(saved?.remote_supervision_allowed),
          qualificationExpiresOn: saved?.qualification_expires_on || '',
          notes: saved?.notes || '',
        }];
      })));
      setClockLocations((clockLocationRows || []).map(row => ({
        key: row.id,
        id: row.id,
        name: row.name,
        address: row.address || '',
        latitude: Number(row.latitude),
        longitude: Number(row.longitude),
        radiusMetres: Number(row.radius_metres),
        isPrimary: Boolean(row.is_primary),
        isActive: Boolean(row.is_active),
      })));
      setLoadError(null);
    } catch (caught) {
      console.error('Failed to load duty and supervision settings', caught);
      setLoadError(caught instanceof Error ? caught.message : 'Duty and supervision settings could not be loaded');
      toast.error('Duty and supervision settings could not be loaded');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const parseLocations = (value: string) => Array.from(new Set(value.split(',').map(item => item.trim()).filter(Boolean)));
  const markChanged = () => onFormChange?.();
  const updateRequirement = (id: string, patch: Partial<RequirementDraft>) => {
    setRequirements(current => ({ ...current, [id]: { ...current[id], ...patch } }));
    markChanged();
  };
  const updateAuthorisation = (id: string, patch: Partial<AuthorisationDraft>) => {
    setAuthorisations(current => ({ ...current, [id]: { ...current[id], ...patch } }));
    markChanged();
  };
  const updateClockLocation = (key: string, patch: Partial<DutyClockLocationDraft>) => {
    setClockLocations(current => current.map(location => location.key === key ? { ...location, ...patch } : patch.isPrimary ? { ...location, isPrimary: false } : location));
    markChanged();
  };

  const save = React.useCallback(async () => {
    if (!user?.id || !canEdit) return;
    if (loadError) throw new Error('Duty and supervision settings must load successfully before they can be changed.');
    setSaving(true);
    try {
      const locationError = getOrganisationLocationValidationError(clockLocations);
      if (locationError) throw new Error(locationError);
      for (const person of staff) {
        const requirement = requirements[person.id];
        if (requirement?.enabled && (
          !Number.isInteger(requirement.preflightMinutes)
          || requirement.preflightMinutes < 0
          || requirement.preflightMinutes > 240
          || !Number.isInteger(requirement.postflightMinutes)
          || requirement.postflightMinutes < 0
          || requirement.postflightMinutes > 240
        )) {
          throw new Error(`${person.name}: supervision coverage must be a whole number from 0 to 240 minutes.`);
        }
        const authorisation = authorisations[person.id];
        if (authorisation?.enabled && (
          !Number.isInteger(authorisation.priority)
          || authorisation.priority < 1
          || !Number.isInteger(authorisation.maximumConcurrent)
          || authorisation.maximumConcurrent < 1
          || authorisation.maximumConcurrent > 20
        )) {
          throw new Error(`${person.name}: priority must be a positive whole number and capacity must be from 1 to 20.`);
        }
      }
      const { error: locationSaveError } = await supabase.rpc('save_organisation_locations', {
        p_locations: clockLocations.map((location) => ({
          id: location.id || null,
          name: location.name.trim(),
          address: location.address.trim(),
          latitude: location.latitude,
          longitude: location.longitude,
          radiusMetres: Math.max(50, Math.min(10000, Math.round(location.radiusMetres))),
          isPrimary: location.isPrimary && location.isActive,
          isActive: location.isActive,
        })),
      });
      if (locationSaveError) throw locationSaveError;
      for (const person of staff) {
        const requirement = requirements[person.id];
        const automatic = requiresAutomaticInstructorSupervision(person.roles);
        if (automatic || requirement?.enabled) {
          const { error } = await supabase.from('instructor_supervision_requirements').upsert({
            instructor_id: person.id,
            supervision_required: true,
            activity_types: ['flight'],
            locations: automatic ? [] : parseLocations(requirement.locations),
            role_mandated: automatic,
            preflight_minutes: Math.max(0, requirement.preflightMinutes),
            postflight_minutes: Math.max(0, requirement.postflightMinutes),
            notes: requirement.notes.trim() || null,
            updated_by: user.id,
            updated_at: new Date().toISOString(),
          }, { onConflict: 'instructor_id' });
          if (error) throw error;
        } else {
          const { error } = await supabase.from('instructor_supervision_requirements').delete().eq('instructor_id', person.id);
          if (error) throw error;
        }

        const authorisation = authorisations[person.id];
        if (authorisation?.enabled) {
          const { error } = await supabase.from('senior_instructor_authorisations').upsert({
            instructor_id: person.id,
            is_active: true,
            priority: Math.max(1, Math.round(authorisation.priority)),
            locations: parseLocations(authorisation.locations),
            activity_types: ['flight'],
            maximum_concurrent: Math.max(1, Math.round(authorisation.maximumConcurrent)),
            remote_supervision_allowed: authorisation.remoteAllowed,
            qualification_expires_on: authorisation.qualificationExpiresOn || null,
            notes: authorisation.notes.trim() || null,
            updated_by: user.id,
            updated_at: new Date().toISOString(),
          }, { onConflict: 'instructor_id' });
          if (error) throw error;
        } else {
          const { error } = await supabase.from('senior_instructor_authorisations').delete().eq('instructor_id', person.id);
          if (error) throw error;
        }
      }
      window.dispatchEvent(new Event('organisation-locations-updated'));
      toast.success('Duty and supervision settings saved');
      await load();
    } finally {
      setSaving(false);
    }
  }, [authorisations, canEdit, clockLocations, load, loadError, requirements, staff, user?.id]);

  useEffect(() => {
    const settingsWindow = window as Window & { __dutysupervisionSettingsSave?: () => Promise<void>; __dutysupervisionSettingsCancel?: () => Promise<void> };
    settingsWindow.__dutysupervisionSettingsSave = save;
    settingsWindow.__dutysupervisionSettingsCancel = load;
    return () => {
      delete settingsWindow.__dutysupervisionSettingsSave;
      delete settingsWindow.__dutysupervisionSettingsCancel;
    };
  }, [load, save]);

  const authorisedCount = useMemo(() => Object.values(authorisations).filter(value => value.enabled).length, [authorisations]);
  const supervisedCount = useMemo(() => Object.values(requirements).filter(value => value.enabled).length, [requirements]);

  if (loading) return <PortalSectionLoader message="Loading duty and supervision settings" compact />;
  if (loadError) return <SettingsLoadError section="Duty & Supervision" error={loadError} onRetry={load} />;

  return (
    <div className="space-y-6 p-4 sm:p-6">
      <div>
        <div className="flex items-center gap-2"><ShieldCheck className="h-5 w-5 text-blue-600" /><h2 className="text-lg font-bold text-gray-950">Duty and supervision</h2></div>
        <p className="mt-1 text-sm text-gray-600">Ordinary instructors automatically require supervision. Configure any additional requirements and rank the senior instructors authorised to provide it.</p>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-xl border border-gray-200 bg-gray-50 p-4"><p className="text-xs font-bold uppercase tracking-wide text-gray-500">Require supervision</p><p className="mt-1 text-2xl font-bold text-gray-950">{supervisedCount}</p></div>
        <div className="rounded-xl border border-gray-200 bg-gray-50 p-4"><p className="text-xs font-bold uppercase tracking-wide text-gray-500">Authorised seniors</p><p className="mt-1 text-2xl font-bold text-gray-950">{authorisedCount}</p></div>
        <div className={`rounded-xl border p-4 ${supervisedCount > 0 && authorisedCount === 0 ? 'border-amber-300 bg-amber-50' : 'border-emerald-200 bg-emerald-50'}`}><p className="text-xs font-bold uppercase tracking-wide text-gray-500">Coverage setup</p><p className="mt-1 flex items-center gap-2 font-bold text-gray-950">{supervisedCount > 0 && authorisedCount === 0 ? <><AlertTriangle className="h-5 w-5 text-amber-600" /> Needs attention</> : <><CheckCircle2 className="h-5 w-5 text-emerald-600" /> Configured</>}</p></div>
      </div>

      <section className="rounded-xl border border-gray-200 bg-gray-50 p-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2"><MapPin className="h-5 w-5 text-blue-600" /><div><h3 className="font-bold text-gray-950">Duty clock locations</h3><p className="text-xs text-gray-500">The mobile app asks for notes when GPS falls outside these radii.</p></div></div>
          {canEdit && <button type="button" onClick={() => { setClockLocations(current => [...current, { key: `new-${Date.now()}`, name: '', address: '', latitude: -36.7391667, longitude: 144.3297222, radiusMetres: 1200, isPrimary: current.length === 0, isActive: true }]); markChanged(); }} className="inline-flex items-center justify-center gap-2 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-bold text-gray-700"><Plus className="h-4 w-4" /> Add location</button>}
        </div>
        <div className="mt-4 space-y-3">
          {clockLocations.map(location => <div key={location.key} className="grid gap-3 rounded-lg border border-gray-200 bg-white p-3 sm:grid-cols-8">
            <label className="sm:col-span-2 text-xs font-bold uppercase tracking-wide text-gray-500">Name<input disabled={!canEdit} value={location.name} onChange={event => updateClockLocation(location.key, { name: event.target.value })} className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm font-normal normal-case tracking-normal" /></label>
            <label className="sm:col-span-3 text-xs font-bold uppercase tracking-wide text-gray-500">Address<input disabled={!canEdit} value={location.address} onChange={event => updateClockLocation(location.key, { address: event.target.value })} className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm font-normal normal-case tracking-normal" /></label>
            <label className="text-xs font-bold uppercase tracking-wide text-gray-500">Latitude<input disabled={!canEdit} type="number" step="0.000001" value={location.latitude} onChange={event => updateClockLocation(location.key, { latitude: Number(event.target.value) })} className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm font-normal" /></label>
            <label className="text-xs font-bold uppercase tracking-wide text-gray-500">Longitude<input disabled={!canEdit} type="number" step="0.000001" value={location.longitude} onChange={event => updateClockLocation(location.key, { longitude: Number(event.target.value) })} className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm font-normal" /></label>
            <label className="text-xs font-bold uppercase tracking-wide text-gray-500">Radius (m)<input disabled={!canEdit} type="number" min="50" max="10000" value={location.radiusMetres} onChange={event => updateClockLocation(location.key, { radiusMetres: Number(event.target.value) })} className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm font-normal" /></label>
            <div className="flex flex-col justify-center gap-2 text-sm text-gray-700"><label className="flex items-center gap-2"><input disabled={!canEdit} type="checkbox" checked={location.isPrimary} onChange={event => updateClockLocation(location.key, { isPrimary: event.target.checked })} /> Primary</label><label className="flex items-center gap-2"><input disabled={!canEdit} type="checkbox" checked={location.isActive} onChange={event => updateClockLocation(location.key, { isActive: event.target.checked })} /> Active</label></div>
          </div>)}
        </div>
      </section>

      <section>
        <div className="mb-3 flex items-center gap-2"><Users className="h-5 w-5 text-indigo-600" /><div><h3 className="font-bold text-gray-950">Instructor supervision requirements</h3><p className="text-xs text-gray-500">Instructors without Senior Instructor or CFI/DCFI authority always require supervision for flight bookings. Additional requirements can still be configured.</p></div></div>
        <div className="space-y-3">
          {staff.map(person => {
            const value = requirements[person.id];
            if (!value) return null;
            const automatic = requiresAutomaticInstructorSupervision(person.roles);
            return (
              <div key={person.id} className="rounded-xl border border-gray-200 p-4">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <p className="font-bold text-gray-950">{person.name}</p>
                    <p className="text-xs text-gray-500">{person.email}</p>
                  </div>
                  {automatic ? (
                    <span className="inline-flex items-center gap-1.5 self-start rounded-full bg-indigo-100 px-2.5 py-1 text-xs font-bold text-indigo-800 sm:self-auto">
                      <ShieldCheck className="h-3.5 w-3.5" />
                      Required by instructor role
                    </span>
                  ) : (
                    <label className="flex items-center gap-2 text-sm font-bold text-gray-700">
                      <input type="checkbox" disabled={!canEdit} checked={value.enabled} onChange={event => updateRequirement(person.id, { enabled: event.target.checked })} className="h-4 w-4" />
                      Requires supervision
                    </label>
                  )}
                </div>
                {value.enabled && (
                  <div className="mt-4 grid gap-3 sm:grid-cols-4">
                    {automatic ? (
                      <div className="sm:col-span-2 rounded-lg border border-indigo-200 bg-indigo-50 p-3">
                        <p className="text-xs font-bold uppercase tracking-wide text-indigo-700">Applies at</p>
                        <p className="mt-1 text-sm font-semibold text-indigo-950">All active locations</p>
                      </div>
                    ) : (
                      <LocationCoveragePicker
                        value={value.locations}
                        locations={clockLocations}
                        disabled={!canEdit}
                        onChange={(locations) => updateRequirement(person.id, { locations })}
                      />
                    )}
                    <label className="text-xs font-bold uppercase tracking-wide text-gray-500">
                      Pre-flight coverage
                      <input disabled={!canEdit} type="number" min="0" value={value.preflightMinutes} onChange={event => updateRequirement(person.id, { preflightMinutes: Number(event.target.value) })} className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm font-normal" />
                    </label>
                    <label className="text-xs font-bold uppercase tracking-wide text-gray-500">
                      Post-flight coverage
                      <input disabled={!canEdit} type="number" min="0" value={value.postflightMinutes} onChange={event => updateRequirement(person.id, { postflightMinutes: Number(event.target.value) })} className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm font-normal" />
                    </label>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      <section>
        <div className="mb-3"><h3 className="font-bold text-gray-950">Authorised senior instructors</h3><p className="text-xs text-gray-500">The lowest priority number is tried first. Roster availability, authorisation, coverage location, duty limits and capacity are checked before priority. An instructor can supervise while conducting their own lesson.</p></div>
        <div className="space-y-3">
          {staff.map(person => {
            const value = authorisations[person.id];
            if (!value) return null;
            return (
              <div key={person.id} className="rounded-xl border border-gray-200 p-4">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"><div><p className="font-bold text-gray-950">{person.name}</p><p className="text-xs text-gray-500">{person.roles.join(', ').replaceAll('_', ' ')}</p></div><label className="flex items-center gap-2 text-sm font-bold text-gray-700"><input type="checkbox" disabled={!canEdit} checked={value.enabled} onChange={event => updateAuthorisation(person.id, { enabled: event.target.checked })} className="h-4 w-4" /> Authorised to supervise</label></div>
                {value.enabled && (
                  <div className="mt-4 grid gap-3 sm:grid-cols-6">
                    <label className="text-xs font-bold uppercase tracking-wide text-gray-500">
                      Priority
                      <input disabled={!canEdit} type="number" min="1" value={value.priority} onChange={event => updateAuthorisation(person.id, { priority: Number(event.target.value) })} className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm font-normal" />
                    </label>
                    <label className="text-xs font-bold uppercase tracking-wide text-gray-500">
                      Capacity
                      <input disabled={!canEdit} type="number" min="1" max="20" value={value.maximumConcurrent} onChange={event => updateAuthorisation(person.id, { maximumConcurrent: Number(event.target.value) })} className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm font-normal" />
                    </label>
                    <LocationCoveragePicker
                      value={value.locations}
                      locations={clockLocations}
                      disabled={!canEdit}
                      onChange={(locations) => updateAuthorisation(person.id, { locations })}
                    />
                    <label className="sm:col-span-2 text-xs font-bold uppercase tracking-wide text-gray-500">
                      Qualification expiry
                      <input disabled={!canEdit} type="date" value={value.qualificationExpiresOn} onChange={event => updateAuthorisation(person.id, { qualificationExpiresOn: event.target.value })} className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm font-normal" />
                    </label>
                    <label className="sm:col-span-6 flex items-center gap-2 text-sm text-gray-700">
                      <input type="checkbox" disabled={!canEdit} checked={value.remoteAllowed} onChange={event => updateAuthorisation(person.id, { remoteAllowed: event.target.checked })} />
                      Remote supervision is permitted by club policy
                    </label>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {saving && <p className="text-sm font-semibold text-blue-700">Saving and reassessing future bookings…</p>}
    </div>
  );
};

export default DutySupervisionSettings;
