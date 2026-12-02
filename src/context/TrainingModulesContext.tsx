import React, { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { supabase } from '../lib/supabase';
import { LessonStudyAsset, TrainingExam, TrainingLesson, TrainingModule, TrainingResource } from '../types';
import { useAuth } from './AuthContext';

type TrainingModulesContextValue = {
  modules: TrainingModule[];
  loading: boolean;
  error: string | null;
  refetch: () => Promise<void>;
  ensureLoaded: () => void;
  addModule: (module: TrainingModule) => Promise<TrainingModule>;
  createBlankModule: () => Promise<TrainingModule>;
  duplicateModule: (moduleId: string, overrides?: Partial<TrainingModule>) => Promise<TrainingModule | null>;
  updateModule: (moduleId: string, updater: (module: TrainingModule) => TrainingModule) => Promise<void>;
  reorderLessons: (moduleId: string, lessonIds: string[]) => Promise<void>;
  deleteModule: (moduleId: string) => Promise<void>;
};

const TrainingModulesContext = createContext<TrainingModulesContextValue | undefined>(undefined);

type DatabaseErrorLike = {
  code?: unknown;
  details?: unknown;
  hint?: unknown;
  message?: unknown;
};

function courseSaveErrorMessage(error: unknown): string {
  const databaseError = error && typeof error === 'object' ? error as DatabaseErrorLike : null;
  const message = typeof databaseError?.message === 'string' ? databaseError.message.trim() : '';
  const details = typeof databaseError?.details === 'string' ? databaseError.details.trim() : '';
  const hint = typeof databaseError?.hint === 'string' ? databaseError.hint.trim() : '';
  const code = typeof databaseError?.code === 'string' ? databaseError.code : '';
  const diagnostic = [message, details, hint].filter(Boolean).join(' ');

  if (/medical_requirement_(?:mode|age)|schema cache|column .* does not exist/i.test(diagnostic)) {
    return 'Course medical settings are not available in the database yet. Refresh after the database update, then try again.';
  }

  if (code === '42501' || /row-level security|permission denied|not authorized|not authorised/i.test(diagnostic)) {
    return 'You do not have permission to change this course. Sign in with an authorised training administrator account and retry.';
  }

  if (/failed to fetch|network|connection|offline/i.test(diagnostic)) {
    return 'The course could not be saved because the portal lost its connection. Check your connection and retry; your form remains open.';
  }

  if (code === '23514' || /check constraint/i.test(diagnostic)) {
    return 'The course contains an invalid setting. Check the medical requirement and age, then try again.';
  }

  return message ? `Course changes could not be saved: ${message}` : 'Course changes could not be saved. Your form remains open; refresh and retry.';
}

// ---- DB row → app type converters ----------------------------------------

function dbCourseToModule(row: Record<string, unknown>, lessons: TrainingLesson[]): TrainingModule {
  const rawExams = Array.isArray(row.exam_requirements) ? row.exam_requirements : [];
  const rawResources = Array.isArray(row.resources) ? row.resources : [];
  return {
    id: row.id as string,
    title: (row.title as string) ?? '',
    description: (row.description as string) ?? '',
    category: (row.category as string) ?? 'Custom',
    version: (row.version as string) ?? '1.0',
    status: (row.status as 'draft' | 'published') ?? 'draft',
    estimatedDurationHours: (row.estimated_duration_hours as number) ?? 6,
    prerequisites: (row.prerequisites as string[]) ?? [],
    objectives: (row.objectives as string[]) ?? [],
    evaluationCriteria: (row.evaluation_criteria as string[]) ?? [],
    tags: (row.tags as string[]) ?? [],
    coursePurpose: (row.course_purpose as TrainingModule['coursePurpose']) ?? 'training',
    reviewConfiguration: (row.review_configuration as TrainingModule['reviewConfiguration']) ?? null,
    assessmentCriteria: (row.assessment_criteria as TrainingModule['assessmentCriteria']) ?? [],
    requiresStudentAcknowledgement: row.requires_student_acknowledgement === undefined || row.requires_student_acknowledgement === null
      ? true
      : Boolean(row.requires_student_acknowledgement),
    twoOccasionCompetencyRuleEnabled: Boolean(row.two_occasion_competency_rule_enabled),
    medicalRequirementMode: (row.medical_requirement_mode as TrainingModule['medicalRequirementMode']) ?? 'none',
    medicalRequirementAge: row.medical_requirement_age === null || row.medical_requirement_age === undefined
      ? null
      : Number(row.medical_requirement_age),
    requiresFlyingDeclaration: Boolean(row.requires_flying_declaration),
    flyingDeclarationTitle: (row.flying_declaration_title as string) ?? 'Flying Declaration',
    flyingDeclarationText: (row.flying_declaration_text as string) ?? '',
    flyingDeclarationVersion: Number(row.flying_declaration_version ?? 1),
    requiresGuardianDeclarationForMinors: row.requires_guardian_declaration_for_minors === undefined || row.requires_guardian_declaration_for_minors === null
      ? true
      : Boolean(row.requires_guardian_declaration_for_minors),
    guardianDeclarationTitle: (row.guardian_declaration_title as string) ?? 'Under 18 Years - Parent/Guardian Declaration',
    guardianDeclarationText: (row.guardian_declaration_text as string) ?? '',
    completionEndorsementEnabled: Boolean(row.completion_endorsement_enabled),
    completionEndorsementType: (row.completion_endorsement_type as string) ?? '',
    completionEndorsementExpiryMonths: row.completion_endorsement_expiry_months === null || row.completion_endorsement_expiry_months === undefined
      ? null
      : Number(row.completion_endorsement_expiry_months),
    completionLicenceEnabled: Boolean(row.completion_licence_enabled),
    completionLicenceType: (row.completion_licence_type as string) ?? '',
    completionLicenceExpiryMonths: row.completion_licence_expiry_months === null || row.completion_licence_expiry_months === undefined
      ? null
      : Number(row.completion_licence_expiry_months),
    exams: rawExams.map((exam: any) => ({
      id: String(exam.id ?? `exam-${Date.now()}`),
      name: String(exam.name ?? ''),
      passMark: Number(exam.passMark ?? exam.pass_mark ?? 80),
    })).filter((exam: TrainingExam) => exam.name.trim()),
    createdBy: (row.created_by as string) ?? undefined,
    lessons,
    resources: rawResources.map((resource: any) => ({
      id: String(resource.id ?? `resource-${Date.now()}`),
      type: ['document', 'video', 'link', 'checklist'].includes(resource.type) ? resource.type : 'document',
      title: String(resource.title ?? ''),
      url: resource.url ? String(resource.url) : undefined,
      notes: resource.notes ? String(resource.notes) : undefined,
    })).filter((resource: TrainingResource) => resource.title.trim()),
    lastUpdated: row.last_updated ? new Date(row.last_updated as string) : new Date(),
  };
}

function dbLessonToLesson(row: Record<string, unknown>): TrainingLesson {
  const rawStudyAssets = Array.isArray(row.study_assets) ? row.study_assets : [];
  return {
    id: row.id as string,
    sequenceId: (row.sequence_id as string) ?? '',
    sequenceCode: (row.sequence_code as string) ?? '',
    sequenceTitle: (row.sequence_title as string) ?? '',
    stage: (row.stage as 'ground' | 'flight' | 'simulator') ?? 'flight',
    durationMinutes: (row.duration_minutes as number) ?? 60,
    minCompetency: (row.min_competency as 'Introduce' | 'Practice' | 'Assess') ?? 'Introduce',
    keyExercises: (row.key_exercises as string[]) ?? [],
    studentPreparation: (row.student_preparation as string) ?? '',
    instructorNotes: (row.instructor_notes as string) ?? '',
    name: (row.name as string) ?? '',
    objective: (row.objective as string) ?? '',
    flightExercises: (row.flight_exercises as string) ?? '',
    theory: (row.theory as string) ?? '',
    studyGuide: (row.study_guide as string) ?? '',
    studyAssets: rawStudyAssets
      .map((asset: Record<string, unknown>): LessonStudyAsset => ({
        id: String(asset.id ?? `study-asset-${Date.now()}`),
        type: asset.type === 'image' ? 'image' : 'document',
        title: String(asset.title ?? ''),
        storagePath: String(asset.storagePath ?? asset.storage_path ?? ''),
        fileName: String(asset.fileName ?? asset.file_name ?? ''),
        mimeType: asset.mimeType ? String(asset.mimeType) : asset.mime_type ? String(asset.mime_type) : null,
        sizeBytes: asset.sizeBytes === undefined || asset.sizeBytes === null
          ? undefined
          : Number(asset.sizeBytes),
        notes: asset.notes ? String(asset.notes) : undefined,
      }))
      .filter((asset: LessonStudyAsset) => asset.title.trim() && asset.storagePath.trim()),
    assessmentCriteria: (row.assessment_criteria as TrainingLesson['assessmentCriteria']) ?? [],
    passMarks: (row.pass_marks as Record<string, string>) ?? {},
    passMarkRepeatRequirements: (row.pass_mark_repeat_requirements as Record<string, boolean>) ?? {},
    isFlightTest: Boolean(row.is_flight_test),
    flightReviewTemplateId: row.flight_review_template_id as string || undefined,
  };
}

function moduleToDbCourse(module: TrainingModule): Record<string, unknown> {
  return {
    title: module.title,
    description: module.description,
    category: module.category,
    version: module.version,
    status: module.status,
    estimated_duration_hours: module.estimatedDurationHours,
    prerequisites: module.prerequisites,
    objectives: module.objectives,
    evaluation_criteria: module.evaluationCriteria,
    tags: module.tags,
    course_purpose: module.coursePurpose ?? 'training',
    review_configuration: module.reviewConfiguration ?? {},
    assessment_criteria: module.assessmentCriteria,
    requires_student_acknowledgement: module.requiresStudentAcknowledgement ?? true,
    two_occasion_competency_rule_enabled: module.twoOccasionCompetencyRuleEnabled ?? false,
    medical_requirement_mode: module.medicalRequirementMode ?? 'none',
    medical_requirement_age: module.medicalRequirementMode === 'age_threshold'
      ? module.medicalRequirementAge ?? null
      : null,
    requires_flying_declaration: module.requiresFlyingDeclaration ?? false,
    flying_declaration_title: module.flyingDeclarationTitle || 'Flying Declaration',
    flying_declaration_text: module.flyingDeclarationText || '',
    flying_declaration_version: module.flyingDeclarationVersion ?? 1,
    requires_guardian_declaration_for_minors: module.requiresGuardianDeclarationForMinors ?? true,
    guardian_declaration_title: module.guardianDeclarationTitle || 'Under 18 Years - Parent/Guardian Declaration',
    guardian_declaration_text: module.guardianDeclarationText || '',
    completion_endorsement_enabled: module.completionEndorsementEnabled ?? false,
    completion_endorsement_type: module.completionEndorsementEnabled ? (module.completionEndorsementType || null) : null,
    completion_endorsement_expiry_months: module.completionEndorsementEnabled && module.completionEndorsementExpiryMonths
      ? module.completionEndorsementExpiryMonths
      : null,
    completion_licence_enabled: module.completionLicenceEnabled ?? false,
    completion_licence_type: module.completionLicenceEnabled ? (module.completionLicenceType || null) : null,
    completion_licence_expiry_months: module.completionLicenceEnabled && module.completionLicenceExpiryMonths
      ? module.completionLicenceExpiryMonths
      : null,
    exam_requirements: module.exams ?? [],
    resources: module.resources ?? [],
    last_updated: module.lastUpdated.toISOString(),
  };
}

function lessonToDbRow(lesson: TrainingLesson, courseId: string, sortOrder: number): Record<string, unknown> {
  return {
    course_id: courseId,
    sort_order: sortOrder,
    name: lesson.name,
    objective: lesson.objective,
    flight_exercises: lesson.flightExercises,
    theory: lesson.theory,
    study_guide: lesson.studyGuide ?? '',
    study_assets: lesson.studyAssets ?? [],
    sequence_id: lesson.sequenceId,
    sequence_code: lesson.sequenceCode,
    sequence_title: lesson.sequenceTitle,
    stage: lesson.stage,
    duration_minutes: lesson.durationMinutes,
    min_competency: lesson.minCompetency,
    key_exercises: lesson.keyExercises,
    student_preparation: lesson.studentPreparation,
    instructor_notes: lesson.instructorNotes,
    assessment_criteria: lesson.assessmentCriteria,
    pass_marks: lesson.passMarks ?? {},
    pass_mark_repeat_requirements: lesson.passMarkRepeatRequirements ?? {},
    is_flight_test: lesson.isFlightTest ?? false,
    flight_review_template_id: lesson.flightReviewTemplateId || null,
  };
}

// ---- Provider ---------------------------------------------------------------

export const TrainingModulesProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user } = useAuth();
  const userId = user?.id;
  const activeUser = useRef(userId);
  const requestedUser = useRef<string>();
  const [resultOwner, setResultOwner] = useState<string>();
  const requestVersion = useRef(0);
  const [modules, setModules] = useState<TrainingModule[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useLayoutEffect(() => {
    if (activeUser.current === userId) return;
    activeUser.current = userId;
    requestVersion.current++;
    requestedUser.current = undefined;
    setResultOwner(undefined);
    setModules([]);
    setError(null);
  }, [userId]);

  const fetchModules = useCallback(async () => {
    if (!userId || activeUser.current !== userId) return;
    const version = ++requestVersion.current;
    requestedUser.current = userId;
    try {
      setLoading(true);
      const [coursesResult, lessonsResult] = await Promise.all([
        supabase.from('training_courses').select('*').order('last_updated', { ascending: false }),
        supabase.from('training_lessons').select('*').order('sort_order', { ascending: true }),
      ]);
      if (version !== requestVersion.current) return;
      if (coursesResult.error) throw coursesResult.error;
      if (lessonsResult.error) throw lessonsResult.error;
      const { data: courses } = coursesResult;
      const { data: lessons } = lessonsResult;

      const lessonsByCourse: Record<string, TrainingLesson[]> = {};
      for (const row of lessons ?? []) {
        const cid = row.course_id as string;
        if (!lessonsByCourse[cid]) lessonsByCourse[cid] = [];
        lessonsByCourse[cid].push(dbLessonToLesson(row as Record<string, unknown>));
      }

      const mapped: TrainingModule[] = (courses ?? []).map((c) =>
        dbCourseToModule(c as Record<string, unknown>, lessonsByCourse[c.id as string] ?? [])
      );
      setModules(mapped);
      setError(null);
    } catch (err) {
      if (version !== requestVersion.current) return;
      console.error('Error fetching training courses:', err);
      setModules([]);
      setError(err instanceof Error ? err.message : 'Training courses could not be loaded');
      toast.error('Failed to load training courses');
    } finally {
      if (version === requestVersion.current) {
        setResultOwner(userId);
        setLoading(false);
      }
    }
  }, [userId]);

  const ensureLoaded = useCallback(() => {
    if (userId && requestedUser.current !== userId) void fetchModules();
  }, [fetchModules, userId]);

  const addModule = useCallback(async (module: TrainingModule): Promise<TrainingModule> => {
    const { data: { user } } = await supabase.auth.getUser();
    const row = { ...moduleToDbCourse(module), created_by: user?.id ?? null };

    const { data, error } = await supabase
      .from('training_courses')
      .insert(row)
      .select()
      .single();

    if (error) {
      console.error('Failed to save training course:', error);
      toast.error(courseSaveErrorMessage(error), { duration: 8000 });
      throw error;
    }

    const saved = dbCourseToModule(data as Record<string, unknown>, []);
    setModules((prev) => [saved, ...prev.filter((m) => m.id !== saved.id)]);
    return saved;
  }, []);

  const createBlankModule = useCallback(async (): Promise<TrainingModule> => {
    const blank: TrainingModule = {
      id: '',
      title: 'New Training Module',
      description: 'Describe the learning outcomes, delivery methods and scope of this module.',
      category: 'Custom',
      version: '1.0',
      status: 'draft',
      estimatedDurationHours: 6,
      prerequisites: [],
      objectives: [],
      evaluationCriteria: [],
      tags: ['draft'],
      coursePurpose: 'training',
      reviewConfiguration: null,
      assessmentCriteria: [],
      requiresStudentAcknowledgement: true,
      twoOccasionCompetencyRuleEnabled: false,
      medicalRequirementMode: 'none',
      medicalRequirementAge: null,
      requiresFlyingDeclaration: false,
      flyingDeclarationTitle: 'Flying Declaration',
      flyingDeclarationText: '',
      flyingDeclarationVersion: 1,
      requiresGuardianDeclarationForMinors: true,
      guardianDeclarationTitle: 'Under 18 Years - Parent/Guardian Declaration',
      guardianDeclarationText: '',
      completionEndorsementEnabled: false,
      completionEndorsementType: '',
      completionEndorsementExpiryMonths: null,
      completionLicenceEnabled: false,
      completionLicenceType: '',
      completionLicenceExpiryMonths: null,
      exams: [],
      lessons: [],
      resources: [],
      lastUpdated: new Date(),
    };
    return addModule(blank);
  }, [addModule]);

  const duplicateModule = useCallback(async (
    moduleId: string,
    overrides?: Partial<TrainingModule>
  ): Promise<TrainingModule | null> => {
    const source = modules.find((m) => m.id === moduleId);
    if (!source) return null;

    const duplicate: TrainingModule = {
      ...source,
      ...overrides,
      id: '',
      title: overrides?.title ?? `${source.title} (Copy)`,
      status: overrides?.status ?? 'draft',
      lastUpdated: new Date(),
    };

    const saved = await addModule(duplicate);

    if (source.lessons.length > 0) {
      const rows = source.lessons.map((l, i) => ({
        ...lessonToDbRow(l, saved.id, i),
        id: undefined,
      }));
      const { error } = await supabase.from('training_lessons').insert(rows);
      if (error) {
        toast.error('Course duplicated but lessons failed to copy');
      } else {
        await fetchModules();
      }
    }

    return saved;
  }, [modules, addModule, fetchModules]);

  const updateModule = useCallback(async (
    moduleId: string,
    updater: (module: TrainingModule) => TrainingModule
  ): Promise<void> => {
    const current = modules.find((m) => m.id === moduleId);
    if (!current) return;

    const updated = updater({ ...current, lastUpdated: new Date() });

    // Update course row
    const { error: courseErr } = await supabase
      .from('training_courses')
      .update(moduleToDbCourse(updated))
      .eq('id', moduleId);

    if (courseErr) {
      console.error('Failed to update training course:', courseErr);
      toast.error(courseSaveErrorMessage(courseErr), { duration: 8000 });
      throw courseErr;
    }

    // Preserve existing lesson IDs so linked syllabus matrix requirements and
    // student records are not deleted by cascading foreign keys on every save.
    const existingLessonIds = new Set(current.lessons.map((lesson) => lesson.id));
    const updatedExistingLessonIds = new Set(
      updated.lessons
        .map((lesson) => lesson.id)
        .filter((lessonId) => existingLessonIds.has(lessonId))
    );
    const removedLessonIds = current.lessons
      .map((lesson) => lesson.id)
      .filter((lessonId) => !updatedExistingLessonIds.has(lessonId));

    if (removedLessonIds.length > 0) {
      const { error: deleteErr } = await supabase
        .from('training_lessons')
        .delete()
        .eq('course_id', moduleId)
        .in('id', removedLessonIds);

      if (deleteErr) {
        toast.error('Failed to remove lessons');
        throw deleteErr;
      }
    }

    for (const [index, lesson] of updated.lessons.entries()) {
      const row = lessonToDbRow(lesson, moduleId, index);
      if (existingLessonIds.has(lesson.id)) {
        const { error: updateErr } = await supabase
          .from('training_lessons')
          .update(row)
          .eq('course_id', moduleId)
          .eq('id', lesson.id);

        if (updateErr) {
          toast.error('Failed to save lesson changes');
          throw updateErr;
        }
      } else {
        const { error: insertErr } = await supabase
          .from('training_lessons')
          .insert(row);

        if (insertErr) {
          toast.error('Failed to save new lesson');
          throw insertErr;
        }
      }
    }

    // Refresh from DB to get server-assigned IDs for new lessons
    const { data: freshLessons } = await supabase
      .from('training_lessons')
      .select('*')
      .eq('course_id', moduleId)
      .order('sort_order', { ascending: true });

    const mappedLessons = (freshLessons ?? []).map((r) => dbLessonToLesson(r as Record<string, unknown>));

    setModules((prev) =>
      prev.map((m) => (m.id === moduleId ? { ...updated, lessons: mappedLessons } : m))
    );
  }, [modules]);

  const reorderLessons = useCallback(async (moduleId: string, lessonIds: string[]): Promise<void> => {
    const current = modules.find((m) => m.id === moduleId);
    if (!current) return;

    const lessonById = new Map(current.lessons.map((lesson) => [lesson.id, lesson]));
    if (
      lessonIds.length !== current.lessons.length ||
      lessonIds.some((lessonId) => !lessonById.has(lessonId))
    ) {
      toast.error('Lesson order is out of date. Refresh and try again.');
      return;
    }

    const lastUpdated = new Date();
    const { error: courseErr } = await supabase
      .from('training_courses')
      .update({ last_updated: lastUpdated.toISOString() })
      .eq('id', moduleId);

    if (courseErr) {
      toast.error('Failed to save lesson order');
      throw courseErr;
    }

    const updates = lessonIds.map((lessonId, sortOrder) =>
      supabase
        .from('training_lessons')
        .update({ sort_order: sortOrder })
        .eq('id', lessonId)
        .eq('course_id', moduleId)
    );

    const results = await Promise.all(updates);
    const lessonErr = results.find((result) => result.error)?.error;
    if (lessonErr) {
      toast.error('Failed to save lesson order');
      throw lessonErr;
    }

    const reorderedLessons = lessonIds.map((lessonId) => lessonById.get(lessonId)!);
    setModules((prev) =>
      prev.map((module) =>
        module.id === moduleId
          ? { ...module, lessons: reorderedLessons, lastUpdated }
          : module
      )
    );
  }, [modules]);

  const deleteModule = useCallback(async (moduleId: string): Promise<void> => {
    const { error } = await supabase
      .from('training_courses')
      .delete()
      .eq('id', moduleId);

    if (error) {
      toast.error('Failed to delete course');
      throw error;
    }

    setModules((prev) => prev.filter((m) => m.id !== moduleId));
  }, []);

  const value = useMemo(
    () => ({
      modules: resultOwner === userId ? modules : [],
      loading: Boolean(userId) && (loading || resultOwner !== userId),
      error: resultOwner === userId ? error : null,
      refetch: fetchModules,
      ensureLoaded,
      addModule,
      createBlankModule,
      duplicateModule,
      updateModule,
      reorderLessons,
      deleteModule,
    }),
    [modules, loading, error, resultOwner, userId, fetchModules, ensureLoaded, addModule, createBlankModule, duplicateModule, updateModule, reorderLessons, deleteModule]
  );

  return <TrainingModulesContext.Provider value={value}>{children}</TrainingModulesContext.Provider>;
};

export const useTrainingModules = (enabled = true) => {
  const context = useContext(TrainingModulesContext);
  const ensureLoaded = context?.ensureLoaded;
  useEffect(() => {
    if (enabled) ensureLoaded?.();
  }, [enabled, ensureLoaded]);
  if (!context) {
    throw new Error('useTrainingModules must be used within a TrainingModulesProvider');
  }
  return context;
};
