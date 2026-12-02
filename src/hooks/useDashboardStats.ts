import { isPrivateAircraft } from '../utils/privateAircraft';
import { useFinancialProviders } from '../context/financialProviderState';
import { useState, useRef } from 'react';
import { supabase } from '../lib/supabase';
import { fetchOwnXeroBalance } from '../lib/xeroMemberBalance';
import { useLatestEffect } from './useLatestEffect';

export interface DashboardStats {
  totalStudents: number;
  totalAircraft: number;
  serviceableAircraft: number;
  unserviceableAircraft: number;
  bookingsToday: number;
  monthlyRevenue: number;
  fleetUtilizationPercent: number;
  openDefects: number;
  pendingApprovals: number;
  recentBookingsToday: Array<{
    id: string;
    studentId?: string;
    studentName: string;
    aircraftRegistration: string;
    startTime: Date;
    endTime: Date;
    status: string;
    instructorName?: string;
  }>;
  alerts: Array<{
    type: 'error' | 'warning' | 'info';
    message: string;
    detail?: string;
  }>;
  myStudentsCount: number;
  myBookingsToday: number;
  myFlightHours: number;
  nextBooking?: {
    id: string;
    startTime: Date;
    endTime: Date;
    status: string;
    location?: string;
    aircraftRegistration: string;
    instructorName?: string;
    supervisorName?: string;
  };
  myPrepaidBalance: number;
  myCreditVisible: boolean;
}

export function useDashboardStats(
  userId?: string,
  userRole?: string,
  scheduleScope: 'global' | 'user' = 'global',
  { includeCredit = true } = {},
) {
  const { capabilities, loading: providersLoading, error: providersError } = useFinancialProviders();
  const readCredit = includeCredit && !providersLoading && !providersError && capabilities.xero.accountingAvailable;
  const [stats, setStats] = useState<DashboardStats>({
    totalStudents: 0,
    totalAircraft: 0,
    serviceableAircraft: 0,
    unserviceableAircraft: 0,
    bookingsToday: 0,
    monthlyRevenue: 0,
    fleetUtilizationPercent: 0,
    openDefects: 0,
    pendingApprovals: 0,
    recentBookingsToday: [],
    alerts: [],
    myStudentsCount: 0,
    myBookingsToday: 0,
    myFlightHours: 0,
    myPrepaidBalance: 0,
    myCreditVisible: false,
  });
  const [loading, setLoading] = useState(true);

  const generation = useRef(0);
  const fetchStats = async () => {
    const request = ++generation.current;
    if (!userId) return;
    try {
      setLoading(true);
      setStats(previous=>({...previous,myCreditVisible:false,myPrepaidBalance:0}));

      const now = new Date();
      const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString();
      const todayEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).toISOString();
      const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).toISOString();
      const monthEnd = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59).toISOString();

      let todaysScheduleQuery = supabase
        .from('bookings')
        .select(`
          id, start_time, end_time, status, private_aircraft_registration,
          student:student_id (id, name),
          instructor:instructor_id (name),
          aircraft:aircraft_id (registration)
        `)
        .is('deleted_at', null)
        .gte('start_time', todayStart)
        .lt('start_time', todayEnd)
        .order('start_time', { ascending: true })
        .limit(5);

      if (scheduleScope === 'user') {
        todaysScheduleQuery = todaysScheduleQuery.or(`student_id.eq.${userId},instructor_id.eq.${userId}`);
      }

      const [
        studentsResult,
        aircraftResult,
        defectsResult,
        bookingsTodayResult,
        monthlyLogsResult,
        pendingBookingsResult,
        allBookingsTodayResult,
      ] = await Promise.all([
        supabase.from('users').select('id', { count: 'exact' }).eq('role', 'student'),
        supabase.from('aircraft').select('id, registration, status, total_hours, hourly_rate'),
        supabase.from('defects').select('id', { count: 'exact' }).eq('status', 'open'),
        supabase
          .from('bookings')
          .select('id', { count: 'exact' })
          .is('deleted_at', null)
          .gte('start_time', todayStart)
          .lt('start_time', todayEnd),
        supabase
          .from('flight_logs')
          .select('flight_duration, aircraft_id, calculated_cost')
          .gte('start_time', monthStart)
          .lte('end_time', monthEnd),
        supabase
          .from('bookings')
          .select('id', { count: 'exact' })
          .is('deleted_at', null)
          .eq('status', 'pending_approval'),
        todaysScheduleQuery,
      ]);

      const allAircraft = (aircraftResult.data || []).filter(aircraft => !isPrivateAircraft(aircraft.id));
      const serviceableCount = allAircraft.filter(a => a.status === 'serviceable').length;
      const unserviceableCount = allAircraft.filter(a => a.status !== 'serviceable').length;

      const flightLogs = monthlyLogsResult.data || [];
      let monthlyRevenue = 0;
      const aircraftMap = new Map(allAircraft.map(a => [a.id, a]));
      for (const log of flightLogs) {
        if (isPrivateAircraft(log.aircraft_id)) { monthlyRevenue += Number(log.calculated_cost || 0); continue; }
        const aircraft = aircraftMap.get(log.aircraft_id);
        if (aircraft) {
          monthlyRevenue += (log.flight_duration || 0) * parseFloat(aircraft.hourly_rate || 0);
        }
      }

      const totalFleetMonthlyHours = flightLogs.filter(log => !isPrivateAircraft(log.aircraft_id)).reduce((sum, log) => sum + (log.flight_duration || 0), 0);
      const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
      const availableHoursPerDay = 8;
      const totalAvailableHours = serviceableCount * availableHoursPerDay * daysInMonth;
      const fleetUtilization = totalAvailableHours > 0
        ? Math.min(100, Math.round((totalFleetMonthlyHours / totalAvailableHours) * 100))
        : 0;

      const recentBookings = (allBookingsTodayResult.data || []).map((b: any) => ({
        id: b.id,
        studentId: b.student?.id,
        studentName: b.student?.name || 'Unknown',
        aircraftRegistration: b.private_aircraft_registration || b.aircraft?.registration || 'Unknown',
        startTime: new Date(b.start_time),
        endTime: new Date(b.end_time),
        status: b.status,
        instructorName: b.instructor?.name,
      }));

      const alerts: DashboardStats['alerts'] = [];

      const groundedAircraft = allAircraft.filter(a => a.status === 'unserviceable');
      for (const aircraft of groundedAircraft) {
        alerts.push({
          type: 'error',
          message: `${aircraft.registration} Unserviceable`,
          detail: 'Grounded pending maintenance',
        });
      }

      const pendingCount = pendingBookingsResult.count || 0;
      if (pendingCount > 0) {
        alerts.push({
          type: 'warning',
          message: `${pendingCount} Booking${pendingCount > 1 ? 's' : ''} Pending Approval`,
          detail: 'Awaiting instructor confirmation',
        });
      }

      const openDefectsCount = defectsResult.count || 0;
      if (openDefectsCount > 0) {
        alerts.push({
          type: 'warning',
          message: `${openDefectsCount} Open Defect${openDefectsCount > 1 ? 's' : ''}`,
          detail: 'Require attention',
        });
      }

      let myStudentsCount = 0;
      let myBookingsToday = 0;
      let myFlightHours = 0;
      let nextBooking: DashboardStats['nextBooking'] = undefined;
      let myPrepaidBalance = 0;
      let myCreditVisible = false;

      if (userRole === 'instructor' || userRole === 'senior_instructor') {
        const [myStudentsResult, myBookingsTodayResult, myHoursResult] = await Promise.all([
          supabase
            .from('bookings')
            .select('student_id')
            .is('deleted_at', null)
            .eq('instructor_id', userId),
          supabase
            .from('bookings')
            .select('id', { count: 'exact' })
            .is('deleted_at', null)
            .eq('instructor_id', userId)
            .gte('start_time', todayStart)
            .lt('start_time', todayEnd),
          supabase
            .from('flight_logs')
            .select('flight_duration')
            .eq('instructor_id', userId),
        ]);

        const uniqueStudents = new Set((myStudentsResult.data || []).map(b => b.student_id));
        myStudentsCount = uniqueStudents.size;
        myBookingsToday = myBookingsTodayResult.count || 0;
        myFlightHours = (myHoursResult.data || []).reduce((sum, log) => sum + (log.flight_duration || 0), 0);

        const nextBookingResult = await supabase
          .from('bookings')
          .select(`
            id, start_time, end_time, status, private_aircraft_registration, location,
            aircraft:aircraft_id (registration),
            student:student_id (name),
            supervisor:supervising_instructor_id (name)
          `)
          .is('deleted_at', null)
          .eq('instructor_id', userId)
          .not('status', 'in', '("cancelled","no-show")')
          .gte('start_time', now.toISOString())
          .order('start_time', { ascending: true })
          .limit(1)
          .maybeSingle();

        if (nextBookingResult.data) {
          const nb = nextBookingResult.data as any;
          nextBooking = {
            id: nb.id,
            startTime: new Date(nb.start_time),
            endTime: new Date(nb.end_time),
            status: nb.status,
            location: nb.location || undefined,
            aircraftRegistration: nb.private_aircraft_registration || nb.aircraft?.registration || 'Unknown',
            instructorName: nb.student?.name,
            supervisorName: nb.supervisor?.name,
          };
        }
      }

      if (userRole === 'student' || userRole === 'pilot') {
        const [myHoursResult, myNextBookingResult, xeroBalanceResult, myBookingsTodayResult] = await Promise.all([
          supabase
            .from('flight_logs')
            .select('flight_duration')
            .eq('student_id', userId),
          supabase
            .from('bookings')
            .select(`
              id, start_time, end_time, status, private_aircraft_registration, location,
              aircraft:aircraft_id (registration),
              instructor:instructor_id (name)
            `)
            .is('deleted_at', null)
            .eq('student_id', userId)
            .not('status', 'in', '("cancelled","no-show")')
            .gte('start_time', now.toISOString())
            .order('start_time', { ascending: true })
            .limit(1)
            .maybeSingle(),
          (readCredit ? fetchOwnXeroBalance().catch(()=>({connected:false,linked:false,availableCredit:undefined})) : Promise.resolve({connected:false,linked:false,availableCredit:undefined})),
          supabase
            .from('bookings')
            .select('id', { count: 'exact' })
            .is('deleted_at', null)
            .eq('student_id', userId)
            .gte('start_time', todayStart)
            .lt('start_time', todayEnd),
        ]);

        myFlightHours = (myHoursResult.data || []).reduce((sum, log) => sum + (log.flight_duration || 0), 0);
        myCreditVisible = Boolean(xeroBalanceResult.connected && xeroBalanceResult.linked);
        myPrepaidBalance = xeroBalanceResult.connected && xeroBalanceResult.linked
          ? Number(xeroBalanceResult.availableCredit)
          : 0;

        if (myNextBookingResult.data) {
          const nb = myNextBookingResult.data as any;
          nextBooking = {
            id: nb.id,
            startTime: new Date(nb.start_time),
            endTime: new Date(nb.end_time),
            status: nb.status === 'pending_supervision' ? 'confirmed' : nb.status,
            location: nb.location || undefined,
            aircraftRegistration: nb.private_aircraft_registration || nb.aircraft?.registration || 'Unknown',
            instructorName: nb.instructor?.name,
          };
        }

        myBookingsToday = (myBookingsTodayResult.count || 0);
      }

      if(request !== generation.current)return;
      setStats({
        totalStudents: studentsResult.count || 0,
        totalAircraft: allAircraft.length,
        serviceableAircraft: serviceableCount,
        unserviceableAircraft: unserviceableCount,
        bookingsToday: bookingsTodayResult.count || 0,
        monthlyRevenue,
        fleetUtilizationPercent: fleetUtilization,
        openDefects: openDefectsCount,
        pendingApprovals: pendingCount,
        recentBookingsToday: recentBookings,
        alerts,
        myStudentsCount,
        myBookingsToday,
        myFlightHours,
        nextBooking,
        myPrepaidBalance,
        myCreditVisible,
      });
    } catch (err) {
      console.error('Error fetching dashboard stats:', err);
    } finally {
      if(request === generation.current)setLoading(false);
    }
  };

  useLatestEffect(() => {
    fetchStats();
    return () => { generation.current++; };
  }, [userId, userRole, scheduleScope, readCredit]);

  return { stats, loading, refetch: fetchStats };
}
