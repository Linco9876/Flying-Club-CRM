import { toLocalDateTimeInputValue, localDateTimeInputToIso } from '../../utils/logDateTime';
import { SearchableSelect } from '../common/SearchableSelect';
import React, { useEffect, useState } from 'react';
import { X, AlertTriangle, Camera, Save } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useAircraft } from '../../hooks/useAircraft';
import { useMaintenanceSettings } from '../../hooks/useMaintenanceSettings';
import { Defect } from '../../types';
import { supabase } from '../../lib/supabase';
import toast from 'react-hot-toast';

interface DefectReportFormProps {
  isOpen: boolean;
  onClose: () => void;
  onSubmit: (defectData: Omit<Defect, 'id'>) => Promise<void>;
  preSelectedAircraftId?: string;
}

export const DefectReportForm: React.FC<DefectReportFormProps> = ({
  isOpen,
  onClose,
  onSubmit,
  preSelectedAircraftId
}) => {
  const { user } = useAuth();
  const { aircraft, loading } = useAircraft({ includeRates: false });
  const { settings: maintenanceSettings } = useMaintenanceSettings();
  const [formData, setFormData] = useState({
    aircraftId: preSelectedAircraftId || '',
    discoveredDateTime: toLocalDateTimeInputValue(new Date()), // YYYY-MM-DDTHH:mm format
    reporter: user?.name || '',
    location: '',
    defectSummary: '',
    detailedDescription: '',
    severity: 'Minor' as 'Minor' | 'Major' | 'Critical',
    groundAircraft: false,
    tachHours: '',
    hobbsHours: ''
  });

  const [uploadedFiles, setUploadedFiles] = useState<File[]>([]);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setFormData(prev => ({
      ...prev,
      aircraftId: preSelectedAircraftId || '',
      reporter: user?.name || prev.reporter
    }));
  }, [preSelectedAircraftId, isOpen, user?.name]);

  useEffect(() => {
    const shouldAutoGround =
      maintenanceSettings.autoGroundOnMajorDefect &&
      (formData.severity === 'Critical' || formData.severity === 'Major');

    if (shouldAutoGround) {
      setFormData(prev => ({ ...prev, groundAircraft: true }));
    }
  }, [formData.severity, maintenanceSettings.autoGroundOnMajorDefect]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    // Validation
    if (!formData.aircraftId || !formData.defectSummary || !formData.detailedDescription) {
      toast.error('Aircraft, defect summary, and detailed description are required');
      return;
    }

    if (maintenanceSettings.defectPhotoRequired && uploadedFiles.length === 0) {
      toast.error('Attach at least one photo or file before submitting this defect');
      return;
    }
    if (!localDateTimeInputToIso(formData.discoveredDateTime)) {
      toast.error('Enter a valid discovered date and time');
      return;
    }
    if (new Date(formData.discoveredDateTime).getTime() > Date.now() + 5 * 60 * 1000) {
      toast.error('The discovered time cannot be in the future.');
      return;
    }
    if (
      (formData.tachHours && Number(formData.tachHours) < 0) ||
      (formData.hobbsHours && Number(formData.hobbsHours) < 0)
    ) {
      toast.error('Aircraft hours cannot be negative.');
      return;
    }

    setIsSubmitting(true);
    const uploadedPaths: string[] = [];

    try {
      const parseOptionalNumber = (value: string) => {
        if (!value) return undefined;
        const parsed = Number(value);
        return Number.isFinite(parsed) ? parsed : undefined;
      };

      // Upload files to private Supabase Storage and store object paths.
      if (uploadedFiles.length > 0) {
        toast.loading('Uploading attachments...', { id: 'upload' });

        for (const file of uploadedFiles) {
          const fileExt = file.name.split('.').pop();
          const fileName = `${Date.now()}-${Math.random().toString(36).substring(7)}.${fileExt}`;
          const filePath = `${formData.aircraftId}/${fileName}`;

          const { data, error } = await supabase.storage
            .from('defect-attachments')
            .upload(filePath, file, {
              cacheControl: '3600',
              upsert: false
            });

          if (error) {
            console.error('Error uploading file:', error);
            throw error;
          }

          uploadedPaths.push(data.path || filePath);
        }
        toast.success('Attachments uploaded successfully', { id: 'upload' });
      }

      const defectData: Omit<Defect, 'id'> = {
        aircraftId: formData.aircraftId,
        reportedBy: formData.reporter,
        dateReported: new Date(formData.discoveredDateTime),
        summary: formData.defectSummary,
        description: formData.detailedDescription,
        status: 'open',
        photos: uploadedPaths,
        severity: formData.severity,
        location: formData.location.trim() || undefined,
        tachHours: parseOptionalNumber(formData.tachHours),
        hobbsHours: parseOptionalNumber(formData.hobbsHours),
        groundedAircraft: formData.groundAircraft
      };

      await onSubmit(defectData);

      if (formData.groundAircraft) {
        toast.success('Defect reported and aircraft grounded successfully!');
      } else {
        toast.success('Defect reported successfully!');
      }

      onClose();

      // Reset form
      setFormData({
        aircraftId: preSelectedAircraftId || '',
        discoveredDateTime: toLocalDateTimeInputValue(new Date()),
        reporter: user?.name || '',
        location: '',
        defectSummary: '',
        detailedDescription: '',
        severity: 'Minor',
        groundAircraft: false,
        tachHours: '',
        hobbsHours: ''
      });
      setUploadedFiles([]);
    } catch (error) {
      console.error('Error submitting defect report:', error);
      toast.dismiss('upload');
      if (uploadedPaths.length > 0) {
        const { error: cleanupError } = await supabase.storage
          .from('defect-attachments')
          .remove(uploadedPaths);
        if (cleanupError) {
          console.warn('Failed to clean up attachments from unsuccessful defect report:', cleanupError);
        }
      }
      toast.error('Failed to create defect report');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    const acceptedTypes = new Set(['image/jpeg', 'image/png', 'application/pdf']);
    const validFiles = files.filter(file => {
      if (!acceptedTypes.has(file.type)) {
        toast.error(`${file.name} is not a JPG, PNG, or PDF.`);
        return false;
      }
      if (file.size > 10 * 1024 * 1024) {
        toast.error(`${file.name} is larger than 10 MB.`);
        return false;
      }
      return true;
    });

    setUploadedFiles(prev => {
      const remainingSlots = Math.max(0, 10 - prev.length);
      if (validFiles.length > remainingSlots) {
        toast.error('A defect report can have up to 10 attachments.');
      }
      return [...prev, ...validFiles.slice(0, remainingSlots)];
    });
    if (validFiles.length > 0) {
      toast.success(`${validFiles.length} file${validFiles.length === 1 ? '' : 's'} ready to upload`);
    }
    e.target.value = '';
  };

  const removeFile = (index: number) => {
    setUploadedFiles(prev => prev.filter((_, i) => i !== index));
  };

  const getSeverityColor = (severity: string) => {
    switch (severity) {
      case 'Critical':
        return 'bg-red-100 text-red-800 border-red-200';
      case 'Major':
        return 'bg-orange-100 text-orange-800 border-orange-200';
      case 'Minor':
        return 'bg-yellow-100 text-yellow-800 border-yellow-200';
      default:
        return 'bg-gray-100 text-gray-800 border-gray-200';
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
      <div role="dialog" aria-modal="true" aria-labelledby="defect-report-title" className="bg-white rounded-lg shadow-xl max-w-3xl w-full max-h-[calc(var(--portal-viewport-height)*0.9)] overflow-y-auto">
        <div className="flex justify-between items-center p-6 border-b border-gray-200">
          <h2 id="defect-report-title" className="text-xl font-semibold text-gray-900 flex items-center">
            <AlertTriangle className="h-5 w-5 mr-2 text-red-600" />
            Report Defect
          </h2>
          <button
            onClick={onClose}
            aria-label="Close defect report"
            className="p-2 hover:bg-gray-100 rounded-lg transition-colors"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-6">
          {/* Aircraft Selection */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-2">
                Aircraft *
              </label>
              <SearchableSelect
                value={formData.aircraftId}
                onChange={(e) => setFormData(prev => ({ ...prev, aircraftId: e.target.value }))}
                className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                required
                disabled={loading}
              >
                <option value="">
                  {loading ? 'Loading aircraft...' : aircraft.length === 0 ? 'No aircraft available' : 'Select aircraft'}
                </option>
                {aircraft.filter(a => !a.isArchived).map(a => (
                  <option key={a.id} value={a.id}>
                    {a.registration} - {a.make} {a.model}
                  </option>
                ))}
              </SearchableSelect>
              {aircraft.length === 0 && !loading && (
                <p className="text-xs text-red-600 mt-1">
                  No aircraft found. Please add aircraft first.
                </p>
              )}
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-2">
                Discovered Date/Time *
              </label>
              <input
                type="datetime-local"
                value={formData.discoveredDateTime}
                onChange={(e) => setFormData(prev => ({ ...prev, discoveredDateTime: e.target.value }))}
                className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                required
              />
            </div>
          </div>

          {/* Reporter and Location */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-2">
                Reporter *
              </label>
              <input
                type="text"
                value={formData.reporter}
                readOnly
                className="w-full px-3 py-2 border border-gray-300 rounded-md bg-gray-50 text-gray-700"
                required
              />
              <p className="mt-1 text-xs text-gray-500">Recorded from your signed-in account.</p>
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-2">
                Location (Optional)
              </label>
              <input
                type="text"
                value={formData.location}
                onChange={(e) => setFormData(prev => ({ ...prev, location: e.target.value }))}
                className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                placeholder="e.g., Hangar 2, Ramp, Runway"
              />
            </div>
          </div>

          {/* Defect Summary */}
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-2">
              Defect Summary *
            </label>
            <input
              type="text"
              value={formData.defectSummary}
              onChange={(e) => setFormData(prev => ({ ...prev, defectSummary: e.target.value }))}
              className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
              placeholder="Brief description of the defect"
              required
            />
          </div>

          {/* Detailed Description */}
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-2">
              Detailed Description *
            </label>
            <textarea
              value={formData.detailedDescription}
              onChange={(e) => setFormData(prev => ({ ...prev, detailedDescription: e.target.value }))}
              className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
              rows={4}
              placeholder="Detailed description of the defect, circumstances, and any relevant information"
              required
            />
          </div>

          {/* Severity and Ground Aircraft */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-2">
                Severity *
              </label>
              <SearchableSelect
                value={formData.severity}
                onChange={(e) => setFormData(prev => ({ ...prev, severity: e.target.value as any }))}
                className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                <option value="Minor">Minor</option>
                <option value="Major">Major</option>
                <option value="Critical">Critical</option>
              </SearchableSelect>
              <div className="mt-2">
                <span className={`inline-flex px-2 py-1 text-xs font-medium rounded-full border ${getSeverityColor(formData.severity)}`}>
                  {formData.severity}
                </span>
              </div>
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-2">
                Aircraft Status
              </label>
              <div className="flex items-center space-x-3 mt-3">
                <input
                  type="checkbox"
                  id="groundAircraft"
                  checked={formData.groundAircraft}
                  onChange={(e) => setFormData(prev => ({ ...prev, groundAircraft: e.target.checked }))}
                  disabled={
                    maintenanceSettings.autoGroundOnMajorDefect &&
                    (formData.severity === 'Major' || formData.severity === 'Critical')
                  }
                  className="h-4 w-4 text-red-600 focus:ring-red-500 border-gray-300 rounded"
                />
                <label htmlFor="groundAircraft" className="text-sm text-gray-700">
                  Ground aircraft (mark as unserviceable)
                </label>
              </div>
              {formData.groundAircraft && (
                <p className="text-xs text-red-600 mt-1">
                  Aircraft will be marked unserviceable and future bookings will be held for review.
                </p>
              )}
            </div>
          </div>

          {/* Tach and Airswitch hours */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-2">
                Tach Hours (Optional)
              </label>
              <input
                type="number"
                step="0.1"
                min="0"
                value={formData.tachHours}
                onChange={(e) => setFormData(prev => ({ ...prev, tachHours: e.target.value }))}
                className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                placeholder="0.0"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-2">
                Airswitch hours (optional)
              </label>
              <input
                type="number"
                step="0.1"
                min="0"
                value={formData.hobbsHours}
                onChange={(e) => setFormData(prev => ({ ...prev, hobbsHours: e.target.value }))}
                className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                placeholder="0.0"
              />
            </div>
          </div>

          {/* File Upload */}
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-2">
              Attach Photos/Files {maintenanceSettings.defectPhotoRequired && <span className="text-red-500">*</span>}
            </label>
            <div className="flex items-center justify-center w-full">
              <label className="flex flex-col items-center justify-center w-full h-32 border-2 border-gray-300 border-dashed rounded-lg cursor-pointer bg-gray-50 hover:bg-gray-100">
                <div className="flex flex-col items-center justify-center pt-5 pb-6">
                  <Camera className="w-8 h-8 mb-4 text-gray-500" />
                  <p className="mb-2 text-sm text-gray-500">
                    <span className="font-semibold">Click to upload</span> photos or documents
                  </p>
                  <p className="text-xs text-gray-500">JPG, PNG, PDF (MAX. 10MB each)</p>
                </div>
                <input
                  type="file"
                  multiple
                  accept=".jpg,.jpeg,.png,.pdf"
                  onChange={handleFileUpload}
                  className="hidden"
                />
              </label>
            </div>

            {/* Uploaded Files */}
            {uploadedFiles.length > 0 && (
              <div className="mt-4 space-y-2">
                <h4 className="text-sm font-medium text-gray-700">Uploaded Files</h4>
                {uploadedFiles.map((file, index) => (
                  <div key={index} className="flex items-center justify-between p-2 bg-gray-50 rounded-lg">
                    <span className="text-sm text-gray-700">{file.name}</span>
                    <button
                      type="button"
                      onClick={() => removeFile(index)}
                      className="text-red-600 hover:text-red-800 p-1"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Submit Buttons */}
          <div className="flex justify-end space-x-3 pt-6 border-t border-gray-200">
            <button
              type="button"
              onClick={onClose}
              className="px-6 py-2 text-gray-700 bg-gray-100 hover:bg-gray-200 rounded-lg transition-colors"
              disabled={isSubmitting}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="flex items-center space-x-2 px-6 py-2 bg-red-600 text-white rounded-lg hover:bg-red-700 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              disabled={isSubmitting}
            >
              <Save className={`h-4 w-4 ${isSubmitting ? 'animate-spin' : ''}`} />
              <span>{isSubmitting ? 'Submitting...' : 'Report Defect'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
