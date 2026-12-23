import { useSavedBalanceUpdates } from './useSavedBalanceUpdates';
import { confirmedMoney } from '../utils/balancePresentation';
import { loadBatchedQuery, loadPagedQuery } from '../utils/trainingRecordQueries';
import { useState, useEffect, useRef } from 'react';
import { supabase } from '../lib/supabase';
import toast from 'react-hot-toast';
import { getSupabaseFunctionErrorMessage } from '../lib/supabaseFunctionErrors';
import { fetchAllMemberXeroBalances, fetchUserXeroBalance } from '../lib/xeroMemberBalance';
import { fetchAllPrepaidLedgerBalances, fetchUserPrepaidLedgerBalance } from '../lib/prepaidLedger';

export interface AccountTransaction {
  id: string;
  userId: string;
  userName: string;
  userEmail: string;
  type: 'topup' | 'flight_charge' | 'refund' | 'adjustment';
  amount: number;
  description: string;
  flightLogId: string | null;
  paymentMethodId: string | null;
  paymentMethodName: string | null;
  balanceAfter: number | null;
  createdAt: string;
  verifiedStatus: 'pending' | 'verified' | 'rejected';
  rejectionNotes: string | null;
  xeroSyncStatus: string | null;
  xeroSyncError: string | null;
  xeroBankTransactionId: string | null;
}

export interface UnpaidFlight {
  id: string;
  userId: string;
  userName: string;
  userEmail: string;
  aircraftRegistration: string;
  flightDate: string;
  flightDuration: number;
  calculatedCost: number | null;
  amountPaid: number;
  amountRemaining: number | null;
  flightTypeId: string | null;
  flightTypeName: string | null;
  paymentType: string | null;
  xeroSyncStatus: string | null;
  xeroSyncError: string | null;
  xeroInvoiceId: string | null;
  xeroInvoiceNumber: string | null;
  xeroPaymentId: string | null;
}

export interface PilotAccount {
  userId: string;
  name: string;
  email: string;
  xeroLinked: boolean;
  balance: number | null;
  checkedAt?: string;
  lastTransactionDate: string | null;
  totalTransactions: number | null;
  unpaidFlightCount: number | null;
}

interface UseBillingAccountsOptions {
  enabled?: boolean;
  includePilotAccounts?: boolean;
  scope?: 'admin' | 'member';
  userId?: string | null;
  stripeAvailable?: boolean;
  xeroAvailable?: boolean;
}

export const useBillingAccounts = (options: UseBillingAccountsOptions = {}) => {
  const enabled = options.enabled !== false;
  const includePilotAccounts = options.includePilotAccounts !== false;
  const scope = options.scope ?? 'admin';
  const scopedUserId = options.userId ?? null;
  const stripeAvailable = options.stripeAvailable === true;
  const xeroAvailable = options.xeroAvailable === true;
  const [transactions, setTransactions] = useState<AccountTransaction[]>([]);
  const [unpaidFlights, setUnpaidFlights] = useState<UnpaidFlight[]>([]);
  const [pilotAccounts, setPilotAccounts] = useState<PilotAccount[]>([]);
  const [loading, setLoading] = useState(true);
  const [pilotAccountsLoading, setPilotAccountsLoading] = useState(true);
  const [pilotBalancesLoading, setPilotBalancesLoading] = useState(false);
  const [pilotBalancesWarning, setPilotBalancesWarning] = useState<string | null>(null);
  const pilotAccountLoad = useRef(0);
  const [xeroConnected, setXeroConnected] = useState(false);
  const [accountXeroLinked, setAccountXeroLinked] = useState<boolean | null>(null);
  const [minimumPrepaidPack, setMinimumPrepaidPack] = useState(1000);
  const [loadWarning, setLoadWarning] = useState<string | null>(null);
  const [balanceWarning, setBalanceWarning] = useState<string | null>(null);

  const withTimeout = async <T,>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        promise,
        new Promise<T>((_, reject) => {
          timer = setTimeout(() => reject(new Error(message)), timeoutMs);
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  };

  useEffect(() => {
    if (!enabled) {
      setLoading(false);
      return;
    }
    void fetchAll({ deferPilotAccounts: true });
    return () => {
      // Invalidate the latest load, including one started by an in-tab retry.
      // eslint-disable-next-line react-hooks/exhaustive-deps
      pilotAccountLoad.current++;
    };
    // Reload the provider-scoped data required by the current billing view.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, includePilotAccounts, scope, scopedUserId, stripeAvailable, xeroAvailable]);

  const createAdminAuditEntry = async ({
    action,
    recordId,
    recordLabel,
    changedFields,
    oldData,
    newData,
  }: {
    action: string;
    recordId: string;
    recordLabel: string;
    changedFields: string[];
    oldData: Record<string, unknown>;
    newData: Record<string, unknown>;
  }) => {
    try {
      const { data: authData } = await supabase.auth.getUser();
      await supabase.from('admin_audit_log').insert({
        occurred_at: new Date().toISOString(),
        actor_id: authData.user?.id ?? null,
        action,
        table_name: 'account_transactions',
        record_id: recordId,
        record_label: recordLabel,
        area: 'Billing',
        changed_fields: changedFields,
        old_data: oldData,
        new_data: newData,
      });
    } catch (error) {
      console.warn('Unable to write billing audit event:', error);
    }
  };

  const fetchAll = async (fetchOptions: { deferPilotAccounts?: boolean } = {}) => {
    if (!enabled) {
      setLoading(false);
      return;
    }
    setLoading(true);
    const accountLoad = ++pilotAccountLoad.current;
    setPilotAccountsLoading(includePilotAccounts);
    setPilotBalancesLoading(includePilotAccounts && scope === 'admin' && xeroAvailable);
    setPilotBalancesWarning(null);
    setLoadWarning(null);
    if (includePilotAccounts) setBalanceWarning(null);
    const memberId = scope === 'member' ? scopedUserId : null;
    const eligibleUsersQuery = supabase
      .from('users')
      .select('id, xero_contact_id')
      .neq('portal_access_scope', 'guest_placeholder');
    const { data: eligibleUsers, error: linkedUsersError } = xeroAvailable && !stripeAvailable
      ? await loadPagedQuery((from, to) => eligibleUsersQuery.not('xero_contact_id', 'is', null).order('id').range(from, to))
      : memberId
      ? await loadPagedQuery((from, to) => eligibleUsersQuery.eq('id', memberId).order('id').range(from, to))
      : await loadPagedQuery((from, to) => eligibleUsersQuery.order('id').range(from, to));
    if (accountLoad !== pilotAccountLoad.current) return;
    if (linkedUsersError) {
      console.error('Error checking Xero account links:', linkedUsersError);
      setTransactions([]);
      setUnpaidFlights([]);
      setPilotAccounts([]);
      setAccountXeroLinked(null);
      setLoadWarning(xeroAvailable
        ? 'Xero account links could not be confirmed.'
        : 'Local financial records could not be loaded.');
      setLoading(false);
      setPilotAccountsLoading(false);
      setPilotBalancesLoading(false);
      return;
    }
    const eligibleUserIds = new Set((eligibleUsers || []).map(row => row.id));
    const xeroLinkedUserIds = new Set(
      (eligibleUsers || [])
        .filter(row => Boolean(row.xero_contact_id))
        .map(row => row.id),
    );
    const memberLinked = memberId ? (xeroAvailable && xeroLinkedUserIds.has(memberId)) : null;
    setAccountXeroLinked(memberLinked);
    const pilotAccountsOnly = scope === 'admin' && includePilotAccounts;
    const coreRequest = pilotAccountsOnly ? Promise.resolve() : Promise.all([
      xeroAvailable && !stripeAvailable && memberLinked === false
        ? Promise.resolve(setTransactions([]))
        : fetchTransactions(memberId, eligibleUserIds),
      xeroAvailable && !stripeAvailable && memberLinked === false
        ? Promise.resolve(setUnpaidFlights([]))
        : fetchUnpaidFlights(memberId, eligibleUserIds),
    ]);
    const pilotAccountsRequest = includePilotAccounts
      ? fetchPilotAccounts(memberId, eligibleUserIds, xeroLinkedUserIds, accountLoad).finally(() => {
        if (accountLoad === pilotAccountLoad.current) setPilotAccountsLoading(false);
      })
      : Promise.resolve();

    if (fetchOptions.deferPilotAccounts) {
      await coreRequest;
      if (accountLoad === pilotAccountLoad.current) setLoading(false);
      void pilotAccountsRequest;
      return;
    }

    await Promise.all([coreRequest, pilotAccountsRequest]);
    if (accountLoad === pilotAccountLoad.current) setLoading(false);
  };

  const fetchTransactions = async (memberUserId?: string | null, linkedUserIds?: Set<string>) => {
    try {
      const allowedUserIds = [...(linkedUserIds || [])];
      if (!memberUserId && allowedUserIds.length === 0) {
        setTransactions([]);
        return;
      }
      const query = supabase
        .from('account_transactions')
        .select(`
          id,
          user_id,
          type,
          amount,
          description,
          flight_log_id,
          payment_method_id,
          balance_after,
          created_at,
          verified_status,
          rejection_notes,
          xero_sync_status,
          xero_sync_error,
          xero_bank_transaction_id,
          users!account_transactions_user_id_fkey(name, email),
          payment_methods(name)
        `)
        .order('created_at', { ascending: false });

      const { data, error } = memberUserId
        ? await loadPagedQuery((from, to) => query.eq('user_id', memberUserId).order('id').range(from, to))
        : await loadBatchedQuery(allowedUserIds, (ids, from, to) => query.in('user_id', ids).order('id').range(from, to));
      if (error) throw error;

      data?.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
      setTransactions(
        (data || []).map((row: any) => ({
          id: row.id,
          userId: row.user_id,
          userName: row.users?.name ?? 'Unknown',
          userEmail: row.users?.email ?? '',
          type: row.type,
          amount: parseFloat(row.amount ?? 0),
          description: row.description ?? '',
          flightLogId: row.flight_log_id ?? null,
          paymentMethodId: row.payment_method_id ?? null,
          paymentMethodName: row.payment_methods?.name ?? null,
          balanceAfter: row.balance_after != null ? parseFloat(row.balance_after) : null,
          createdAt: row.created_at,
          verifiedStatus: row.verified_status ?? 'pending',
          rejectionNotes: row.rejection_notes ?? null,
          xeroSyncStatus: row.xero_sync_status ?? null,
          xeroSyncError: row.xero_sync_error ?? null,
          xeroBankTransactionId: row.xero_bank_transaction_id ?? null,
        }))
      );
    } catch (err) {
      console.error('Error fetching transactions:', err);
      setLoadWarning('Portal transactions could not be loaded.');
    }
  };

const fetchUnpaidFlights = async (
    memberUserId?: string | null,
    linkedUserIds?: Set<string>,
  ) => {
    try {
      const allowedUserIds = [...(linkedUserIds || [])];
      if (!memberUserId && allowedUserIds.length === 0) {
        setUnpaidFlights([]);
        return;
      }
      const query = supabase
        .from('flight_logs')
        .select(`
          id,
          student_id,
          start_time,
          flight_duration,
          private_aircraft_registration,
          calculated_cost,
          flight_type_id,
          payment_status,
          payment_type,
          xero_sync_status,
          xero_sync_error,
          xero_invoice_id,
          xero_invoice_number,
          xero_payment_id,
          booking:booking_id(
            is_guest_booking,
            guest_name,
            guest_email
          ),
          aircraft!flight_logs_aircraft_id_fkey(registration),
          users!flight_logs_student_id_fkey(name, email),
          flight_types(name)
        `)
        .or('payment_status.is.null,payment_status.eq.unpaid,payment_status.eq.pending')
        .order('start_time', { ascending: false });
      if (scope === 'admin') {
        // Issued invoices and shared payers use the Xero records view.
        query.is('xero_invoice_id', null).not('has_shared_charge', 'is', true)
          .gt('calculated_cost', 0).not('is_test_mode', 'is', true).or('stripe_mode.is.null,stripe_mode.neq.test');
      }

      const { data, error } = memberUserId
        ? await loadPagedQuery((from, to) => query.eq('student_id', memberUserId).order('id').range(from, to))
        : await loadBatchedQuery(allowedUserIds, (ids, from, to) => query.in('student_id', ids).order('id').range(from, to));
      if (error) throw error;

      data?.sort((a, b) => String(b.start_time).localeCompare(String(a.start_time)));
      const flightIds = (data || []).map((row: any) => row.id);
      const paidByFlight: Record<string, number> = {};
      if (flightIds.length > 0) {
        const { data: paymentRows, error: paymentsError } = await loadBatchedQuery(flightIds, (batchIds, from, to) => supabase
          .from('account_transactions')
          .select('flight_log_id, amount, type, verified_status')
          .eq('type', 'flight_charge')
          .eq('verified_status', 'verified')
          .in('flight_log_id', batchIds).order('id').range(from, to));

        if (paymentsError) throw paymentsError;
        (paymentRows || []).forEach((tx: any) => {
          const flightId = tx.flight_log_id;
          paidByFlight[flightId] = (paidByFlight[flightId] ?? 0) + parseFloat(tx.amount ?? 0);
        });
      }

      const mappedFlights = (data || []).map((row: any) => {
          const calculatedCost = row.calculated_cost != null ? parseFloat(row.calculated_cost) : null;
          const amountPaid = paidByFlight[row.id] ?? 0;
          const amountRemaining = calculatedCost == null ? null : Math.max(0, Math.round((calculatedCost - amountPaid + Number.EPSILON) * 100) / 100);
          const booking = Array.isArray(row.booking) ? row.booking[0] : row.booking;
          const isGuestBooking = Boolean(booking?.is_guest_booking);
          return {
          id: row.id,
          userId: row.student_id,
          userName: isGuestBooking ? (booking?.guest_name ?? 'Guest') : (row.users?.name ?? 'Unknown'),
          userEmail: isGuestBooking ? (booking?.guest_email ?? '') : (row.users?.email ?? ''),
          aircraftRegistration: row.private_aircraft_registration || row.aircraft?.registration || 'Unknown',
          flightDate: row.start_time,
          flightDuration: parseFloat(row.flight_duration ?? 0),
          calculatedCost,
          amountPaid,
          amountRemaining,
          flightTypeId: row.flight_type_id ?? null,
          flightTypeName: row.flight_types?.name ?? null,
          paymentType: row.payment_type ?? null,
          xeroSyncStatus: row.xero_sync_status ?? null,
          xeroSyncError: row.xero_sync_error ?? null,
          xeroInvoiceId: row.xero_invoice_id ?? null,
          xeroInvoiceNumber: row.xero_invoice_number ?? null,
          xeroPaymentId: row.xero_payment_id ?? null,
        };
      });

      setUnpaidFlights(mappedFlights);

    } catch (err) {
      console.error('Error fetching unpaid flights:', err);
      setLoadWarning('Outstanding flight records could not be loaded.');
    }
  };

  const fetchPilotAccounts = async (
    memberUserId?: string | null,
    eligibleUserIds?: Set<string>,
    xeroLinkedUserIds?: Set<string>,
    accountLoad = pilotAccountLoad.current,
  ) => {
    try {
      if (memberUserId) {
        const { data: userRow, error: userError } = await supabase
          .from('users')
          .select('id, name, email, xero_contact_id')
          .eq('id', memberUserId)
          .maybeSingle();
        if (userError) throw userError;
        if (!userRow) {
          setPilotAccounts([]);
          return;
        }

        const xeroLinked = xeroAvailable &&
          Boolean(userRow.xero_contact_id) &&
          Boolean(xeroLinkedUserIds?.has(memberUserId));
        if (!xeroLinked && !stripeAvailable) {
          setXeroConnected(false);
          setPilotAccounts([{
            userId: userRow.id,
            name: userRow.name,
            email: userRow.email,
            xeroLinked: false,
            balance: null,
            lastTransactionDate: null,
            totalTransactions: null,
            unpaidFlightCount: null,
          }]);
          return;
        }

        const ledger = await fetchUserPrepaidLedgerBalance(memberUserId, { readXero: false });
        let useXeroBalances = false;
        let xeroBalance: number | null = null;
        if (xeroAvailable) try {
          const xeroData = await withTimeout(
            fetchUserXeroBalance(memberUserId),
            6_000,
            'Xero took too long to return this member balance.'
          );
          useXeroBalances = Boolean(xeroData.connected && xeroData.linked !== false);
          setXeroConnected(useXeroBalances);
          setMinimumPrepaidPack(Number(xeroData.minimumPrepaidPack ?? 1000));
          xeroBalance = confirmedMoney(xeroData.availableCredit);
        } catch (error) {
          console.warn('Unable to confirm member Xero balance:', error);
          setXeroConnected(false);
          setBalanceWarning(error instanceof Error ? error.message : 'Xero member balance could not be confirmed.');
        }

        const { data: unpaid, error: unpaidError } = await supabase
          .from('flight_logs')
          .select('id')
          .eq('student_id', memberUserId)
          .or('payment_status.is.null,payment_status.eq.unpaid,payment_status.eq.pending');
        if (unpaidError) throw unpaidError;

        setPilotAccounts([{
          userId: userRow.id,
          name: userRow.name,
          email: userRow.email,
          xeroLinked,
          balance: useXeroBalances ? xeroBalance : null,
          lastTransactionDate: ledger.lastTransactionDate,
          totalTransactions: ledger.totalTransactions,
          unpaidFlightCount: (unpaid || []).length,
        }]);
        return;
      }

      // Get all users
      const { data: users, error: usersError } = await loadPagedQuery((from, to) => supabase
        .from('users')
        .select('id, name, email, xero_contact_id')
        .neq('portal_access_scope', 'guest_placeholder')
        .order('name').order('id').range(from, to));

      if (usersError) throw usersError;

      const ledgerByUser = await fetchAllPrepaidLedgerBalances({ readXero: false });

      // Get unpaid flight counts per user
      const allowedUserIds = [...(eligibleUserIds || [])];
      const unpaidResult = allowedUserIds.length > 0
        ? await loadBatchedQuery(allowedUserIds, (batchIds, from, to) => supabase
            .from('flight_logs')
            .select('student_id')
            .in('student_id', batchIds)
            .or('calculated_cost.gt.0,xero_invoice_id.not.is.null')
            .not('is_test_mode', 'is', true).or('stripe_mode.is.null,stripe_mode.neq.test')
            .or('payment_status.is.null,payment_status.eq.unpaid,payment_status.eq.pending').order('id').range(from, to))
        : { data: [], error: null };
      const { data: unpaid, error: unpaidError } = unpaidResult;

      if (unpaidError) throw unpaidError;

      const unpaidByUser: Record<string, number> = {};
      (unpaid || []).forEach((f: any) => {
        unpaidByUser[f.student_id] = (unpaidByUser[f.student_id] ?? 0) + 1;
      });

      if (accountLoad !== pilotAccountLoad.current) return;
      setPilotAccounts(
        (users || []).map((u: any) => {
          const xeroLinked = xeroAvailable &&
            Boolean(u.xero_contact_id) &&
            Boolean(xeroLinkedUserIds?.has(u.id));
          return {
            userId: u.id,
            name: u.name,
            email: u.email,
            xeroLinked,
            balance: null,
            lastTransactionDate: xeroLinked ? (ledgerByUser[u.id]?.lastTransactionDate ?? null) : null,
            totalTransactions: xeroLinked ? (ledgerByUser[u.id]?.totalTransactions ?? 0) : null,
            unpaidFlightCount: xeroLinked ? (unpaidByUser[u.id] ?? 0) : null,
          };
        })
      );
      if (xeroAvailable && xeroLinkedUserIds?.size) void refreshPilotBalances(accountLoad);
      else setPilotBalancesLoading(false);
    } catch (err) {
      console.error('Error fetching pilot accounts:', err);
      if (accountLoad !== pilotAccountLoad.current) return;
      if (!memberUserId) setPilotBalancesLoading(false);
      setBalanceWarning('Pilot account records could not be loaded.');
    }
  };

  const refreshPilotBalances = async (accountLoad = pilotAccountLoad.current, silent = false) => {
    if (!silent) setPilotBalancesLoading(true);
    setPilotBalancesWarning(null);
    try {
      const xero = await fetchAllMemberXeroBalances();
      if (accountLoad !== pilotAccountLoad.current) return;
      if (!xero.connected || !Array.isArray(xero.balances)) throw new Error('Xero did not return the pilot balances.');
      const balances = new Map(xero.balances.flatMap(balance =>
        balance.userId && balance.linked ? [[balance.userId, balance] as const] : []));
      setPilotAccounts(accounts => accounts.map(account => {
        const row = account.xeroLinked ? balances.get(account.userId) : undefined;
        if (row?.checkedAt && account.checkedAt && Date.parse(row.checkedAt) < Date.parse(account.checkedAt)) return account;
        return { ...account, balance: confirmedMoney(row?.availableCredit), checkedAt: row?.checkedAt };
      }));
      setXeroConnected(true);
      setMinimumPrepaidPack(Number(xero.minimumPrepaidPack ?? 1000));
    } catch (error) {
      if (accountLoad !== pilotAccountLoad.current) return;
      setPilotBalancesWarning(error instanceof Error ? error.message : 'Could not check pilot balances in Xero.');
    } finally {
      if (accountLoad === pilotAccountLoad.current) setPilotBalancesLoading(false);
    }
  };

  useSavedBalanceUpdates(enabled && scope === 'admin' && includePilotAccounts && xeroAvailable, async () => {
    if (!pilotAccountsLoading && !pilotBalancesLoading) await refreshPilotBalances(pilotAccountLoad.current, true);
  });

  const checkPilotBalance = async (userId: string) => {
    const accountLoad = pilotAccountLoad.current;
    const credit = await fetchUserXeroBalance(userId, { forceRefresh: true });
    if (accountLoad !== pilotAccountLoad.current) return;
    setPilotAccounts(accounts => accounts.map(account => account.userId === userId && account.xeroLinked
      ? { ...account, balance: confirmedMoney(credit.availableCredit), checkedAt: credit.checkedAt }
      : account));
    setXeroConnected(true);
  };

  const addTopUp = async (userId: string, amount: number, description: string, paymentMethodId?: string, transactionDate?: string, options?: { autoVerify?: boolean }) => {
    try {
      if (!xeroAvailable) throw new Error('Xero is disconnected. Prepaid top-ups are unavailable.');
      if (!Number.isFinite(amount) || amount < 1000 || amount % 1000 !== 0) {
        throw new Error('Top-ups must be made in $1000 increments.');
      }

      const createdAt = transactionDate
        ? new Date(`${transactionDate}T12:00:00`).toISOString()
        : new Date().toISOString();
      const autoVerify = Boolean(options?.autoVerify);
      const currentLedger = autoVerify ? await fetchUserPrepaidLedgerBalance(userId) : null;

      // Insert as pending — balance is NOT applied until an admin verifies the payment
      const { error: txError } = await supabase
        .from('account_transactions')
        .insert({
          user_id: userId,
          type: 'topup',
          amount,
          description: description || 'Account top-up',
          payment_method_id: paymentMethodId ?? null,
          created_at: createdAt,
          balance_after: autoVerify && currentLedger
            ? Math.round((currentLedger.verifiedBalance + amount + Number.EPSILON) * 100) / 100
            : null,
          verified_status: autoVerify ? 'verified' : 'pending',
        });

      if (txError) throw txError;

      toast.success('Top-up recorded — awaiting verification');
      await fetchAll();
    } catch (err) {
      console.error('Error adding top-up:', err);
      toast.error(scope === 'admin' && err instanceof Error ? err.message : 'Could not record the top-up. Please try again.');
      throw err;
    }
  };

  const getPilotAccountPaymentMethodId = async () => {
    const { data, error } = await supabase
      .from('payment_methods')
      .select('id,name')
      .eq('active', true);
    if (error) throw error;
    return (data || []).find((method: any) => {
      const name = String(method.name || '').toLowerCase();
      return name.includes('pilot account') || name.includes('pre-paid') || name.includes('prepaid');
    })?.id ?? null;
  };

  const updateFlightPaidIfSettled = async (flightLogId: string, paymentType = 'Split payment') => {
    const { data: flightLog, error: flightError } = await supabase
      .from('flight_logs')
      .select('calculated_cost')
      .eq('id', flightLogId)
      .maybeSingle();
    if (flightError) throw flightError;
    const cost = parseFloat(flightLog?.calculated_cost ?? 0);
    if (!Number.isFinite(cost) || cost <= 0) return;

    const { data: txRows, error: txError } = await supabase
      .from('account_transactions')
      .select('amount')
      .eq('flight_log_id', flightLogId)
      .eq('type', 'flight_charge')
      .eq('verified_status', 'verified');
    if (txError) throw txError;

    const paid = (txRows || []).reduce((sum: number, tx: any) => sum + parseFloat(tx.amount ?? 0), 0);
    await supabase
      .from('flight_logs')
      .update({
        payment_status: paid + 0.005 >= cost ? 'paid' : 'pending',
        payment_type: paid + 0.005 >= cost ? paymentType : 'Split payment',
      })
      .eq('id', flightLogId);
  };

  const createFlightPaymentCheckout = async (flightLogId: string, amount?: number) => {
    try {
      if (!stripeAvailable) throw new Error('Stripe is disconnected. Online payment links are unavailable.');
      const returnUrl = `${window.location.origin}/billing`;
      const { data, error } = await supabase.functions.invoke('create-flight-payment-checkout', {
        body: {
          flightLogId,
          amount,
          successUrl: `${returnUrl}?stripe_flight=success`,
          cancelUrl: `${returnUrl}?stripe_flight=cancelled`,
        },
      });

      if (error) throw new Error(await getSupabaseFunctionErrorMessage(error, 'Failed to create Stripe payment link'));
      if (!data?.checkoutUrl) throw new Error('Stripe checkout did not return a payment link');

      toast.success('Stripe checkout link ready');
      await fetchAll();
      return data as { checkoutUrl: string; sessionId: string; flightLogId: string };
    } catch (err) {
      console.error('Error creating Stripe flight payment checkout:', err);
      toast.error(err instanceof Error ? err.message : 'Failed to create Stripe payment link');
      throw err;
    }
  };

  const chargeFlightSavedCard = async (flightLogId: string, amount?: number) => {
    try {
      if (!stripeAvailable) throw new Error('Stripe is disconnected. Saved-card charges are unavailable.');
      const { data, error } = await supabase.functions.invoke('charge-flight-saved-card', {
        body: { flightLogId, amount },
      });

      if (error) throw new Error(await getSupabaseFunctionErrorMessage(error, 'Failed to charge saved card'));

      if ((data as any)?.ok) {
        toast.success('Saved card charged and flight marked paid');
      } else if ((data as any)?.requiresAction) {
        toast.error('The cardholder needs to authenticate this card payment');
      } else {
        toast('Stripe payment is pending confirmation');
      }
      await fetchAll();
      return data as { ok?: boolean; status?: string; paymentIntentId?: string; requiresAction?: boolean };
    } catch (err) {
      console.error('Error charging saved card:', err);
      toast.error(err instanceof Error ? err.message : 'Failed to charge saved card');
      throw err;
    }
  };

  const syncFlightInvoiceToXero = async (flightLogId: string) => {
    try {
      if (!xeroAvailable) throw new Error('Xero is disconnected. Accounting sync is unavailable.');
      const { data, error } = await supabase.functions.invoke('xero-sync', {
        body: { action: 'sync-flight-invoice', flightLogId },
      });
      if (error) throw new Error(await getSupabaseFunctionErrorMessage(error, 'Failed to sync Xero invoice'));
      toast.success(`Xero invoice ${((data as any)?.invoiceNumber || (data as any)?.invoiceId || '').toString().trim() || 'created'}`);
      await fetchAll();
      return data;
    } catch (err) {
      console.error('Error syncing Xero invoice:', err);
      toast.error(err instanceof Error ? err.message : 'Failed to sync Xero invoice');
      throw err;
    }
  };

  const applyXeroPaymentsForFlight = async (flightLogId: string) => {
    try {
      if (!xeroAvailable) throw new Error('Xero is disconnected. Xero payments cannot be applied.');
      const { data, error } = await supabase.functions.invoke('xero-sync', {
        body: { action: 'apply-flight-payments', flightLogId },
      });
      if (error) throw new Error(await getSupabaseFunctionErrorMessage(error, 'Failed to apply Xero payments'));
      const count = Array.isArray((data as any)?.payments) ? (data as any).payments.length : 0;
      toast.success(count > 0 ? `${count} Xero payment${count === 1 ? '' : 's'} applied` : 'No eligible payments to apply');
      await fetchAll();
      return data;
    } catch (err) {
      console.error('Error applying Xero payments:', err);
      toast.error(err instanceof Error ? err.message : 'Failed to apply Xero payments');
      throw err;
    }
  };

  const applyPilotAccountPayment = async (flightLogId: string, amount: number) => {
    try {
      if (!xeroAvailable) throw new Error('Xero is disconnected. Prepaid account payments are unavailable.');
      const paymentAmount = Math.round((amount + Number.EPSILON) * 100) / 100;
      if (!Number.isFinite(paymentAmount) || paymentAmount <= 0) {
        throw new Error('Enter a payment amount greater than $0');
      }

      const { data: flightLog, error: flightError } = await supabase
        .from('flight_logs')
        .select('id, student_id, start_time, calculated_cost, payment_status, private_aircraft_registration, aircraft!flight_logs_aircraft_id_fkey(registration)')
        .eq('id', flightLogId)
        .maybeSingle();
      if (flightError) throw flightError;
      if (!flightLog) throw new Error('Flight log not found');
      if (flightLog.payment_status === 'paid') throw new Error('This flight is already paid');

      const { data: txRows, error: txError } = await supabase
        .from('account_transactions')
        .select('amount')
        .eq('flight_log_id', flightLogId)
        .eq('type', 'flight_charge')
        .eq('verified_status', 'verified');
      if (txError) throw txError;

      const cost = parseFloat(flightLog.calculated_cost ?? 0);
      const paid = (txRows || []).reduce((sum: number, tx: any) => sum + parseFloat(tx.amount ?? 0), 0);
      const remaining = Math.max(0, Math.round((cost - paid + Number.EPSILON) * 100) / 100);
      if (paymentAmount > remaining + 0.005) {
        throw new Error(`Payment is greater than the remaining balance of $${remaining.toFixed(2)}`);
      }

      const ledger = await fetchUserPrepaidLedgerBalance(flightLog.student_id);
      const currentBalance = Number(ledger.verifiedBalance ?? 0);
      const topUpIncrement = Number(minimumPrepaidPack ?? 1000);
      if (!ledger.xeroConnected) {
        throw new Error('Prepaid cannot be used until Xero credit can be confirmed. The old CRM prepaid balance is no longer used.');
      }
      if (currentBalance <= 0.005) {
        throw new Error(`Prepaid is locked until the member has positive Xero credit. Top-ups can only be made in $${topUpIncrement.toFixed(2)} increments.`);
      }
      if (paymentAmount > currentBalance + 0.005) {
        const requiredTopUp = Math.max(topUpIncrement, Math.ceil((paymentAmount - currentBalance) / topUpIncrement) * topUpIncrement);
        throw new Error(`This member only has $${currentBalance.toFixed(2)} of Xero credit available, so prepaid cannot cover this amount. Add a $${requiredTopUp.toFixed(2)} top-up first. Top-ups can only be made in $${topUpIncrement.toFixed(2)} increments.`);
      }

      const newBalance = Math.round((currentBalance - paymentAmount + Number.EPSILON) * 100) / 100;
      const paymentMethodId = await getPilotAccountPaymentMethodId();
      const aircraft = Array.isArray(flightLog.aircraft) ? flightLog.aircraft[0] : flightLog.aircraft;
      const description = `Pilot account split payment - ${flightLog.private_aircraft_registration || aircraft?.registration || 'aircraft'} flight on ${new Date(flightLog.start_time).toLocaleDateString('en-AU')}`;

      const { error: insertError } = await supabase
        .from('account_transactions')
        .insert({
          user_id: flightLog.student_id,
          type: 'flight_charge',
          amount: paymentAmount,
          description,
          flight_log_id: flightLogId,
          payment_method_id: paymentMethodId,
          balance_after: newBalance,
          verified_status: 'pending',
        });
      if (insertError) throw insertError;

      const { error: syncError } = await supabase.functions.invoke('xero-sync', { body: { action: 'sync-flight-invoice', flightLogId } });
      if (syncError) throw new Error('Prepaid request saved, but the Xero invoice needs attention before credit can be applied. Do not submit the payment again.');
      await applyXeroPaymentsForFlight(flightLogId);
      await updateFlightPaidIfSettled(flightLogId);
      toast.success('Xero prepaid allocation confirmed');
      await fetchAll();
    } catch (err) {
      console.error('Error applying pilot account payment:', err);
      toast.error(err instanceof Error ? err.message : 'Failed to apply pilot account payment');
      throw err;
    }
  };

  const verifyTransaction = async (transactionId: string) => {
    try {
      if (!xeroAvailable) throw new Error('Xero is disconnected. Prepaid top-ups cannot be verified.');
      const { data: tx, error: fetchError } = await supabase
        .from('account_transactions')
        .select('id, amount, user_id, verified_status, type, xero_sync_status, xero_sync_error, rejection_notes')
        .eq('id', transactionId)
        .maybeSingle();

      if (fetchError) throw fetchError;
      if (!tx) throw new Error('Transaction not found');

      const currentLedger = await fetchUserPrepaidLedgerBalance(tx.user_id);
      const nextBalance = tx.type === 'topup'
        ? Math.round((currentLedger.verifiedBalance + Math.abs(Number(tx.amount || 0)) + Number.EPSILON) * 100) / 100
        : null;

      const { error: verifyError } = await supabase
        .from('account_transactions')
        .update({
          verified_status: 'verified',
          rejection_notes: null,
          balance_after: nextBalance,
          xero_sync_status: tx.type === 'topup' ? 'queued' : tx.xero_sync_status,
          xero_sync_error: tx.type === 'topup' ? null : tx.xero_sync_error,
        })
        .eq('id', transactionId);

      if (verifyError) throw verifyError;

      let suffix = '';
      if (tx.type === 'topup') {
        const { error } = await supabase.functions.invoke('xero-sync', {
          body: { action: 'sync-transaction', transactionId },
        });
        if (error) {
          console.error('Verified top-up but failed to reconcile against Xero:', error);
          suffix = '. Xero reconciliation still needs attention';
        } else {
          suffix = ' and queued for Xero reconciliation';
        }
      }

      await createAdminAuditEntry({
        action: 'UPDATE',
        recordId: transactionId,
        recordLabel: 'Account top-up verification',
        changedFields: ['verified_status', 'balance_after', 'xero_sync_status'],
        oldData: {
          verified_status: tx.verified_status,
          rejection_notes: tx.rejection_notes,
          xero_sync_status: tx.xero_sync_status,
          xero_sync_error: tx.xero_sync_error,
        },
        newData: {
          verified_status: 'verified',
          balance_after: nextBalance,
          xero_sync_status: tx.type === 'topup' ? 'queued' : tx.xero_sync_status,
        },
      });

      toast.success(`Payment verified${suffix}`);
      await fetchAll();
    } catch (err) {
      console.error('Error verifying transaction:', err);
      toast.error('Failed to verify payment');
      throw err;
    }
  };

  const rejectTransaction = async (transactionId: string, notes: string) => {
    try {
      const { data: existingTx, error: existingTxError } = await supabase
        .from('account_transactions')
        .select('verified_status, rejection_notes, xero_sync_status')
        .eq('id', transactionId)
        .maybeSingle();

      if (existingTxError) throw existingTxError;

      const { error: rejectError } = await supabase
        .from('account_transactions')
        .update({
          verified_status: 'rejected',
          rejection_notes: notes,
          xero_sync_status: 'cancelled',
          xero_sync_error: null,
        })
        .eq('id', transactionId);

      if (rejectError) throw rejectError;

      await createAdminAuditEntry({
        action: 'UPDATE',
        recordId: transactionId,
        recordLabel: 'Account top-up rejection',
        changedFields: ['verified_status', 'rejection_notes', 'xero_sync_status'],
        oldData: {
          verified_status: existingTx?.verified_status ?? null,
          rejection_notes: existingTx?.rejection_notes ?? null,
          xero_sync_status: existingTx?.xero_sync_status ?? null,
        },
        newData: {
          verified_status: 'rejected',
          rejection_notes: notes,
          xero_sync_status: 'cancelled',
        },
      });

      toast.success('Payment rejected');
      await fetchAll();
    } catch (err) {
      console.error('Error rejecting transaction:', err);
      toast.error('Failed to reject payment');
      throw err;
    }
  };

  const retryTransactionXeroSync = async (transactionId: string) => {
    try {
      if (!xeroAvailable) throw new Error('Xero is disconnected. Reconciliation retry is unavailable.');
      const { error } = await supabase.functions.invoke('xero-sync', {
        body: { action: 'sync-transaction', transactionId },
      });
      if (error) throw new Error(await getSupabaseFunctionErrorMessage(error, 'Failed to retry Xero reconciliation'));
      toast.success('Xero reconciliation retried');
      await fetchAll();
    } catch (err) {
      console.error('Error retrying transaction Xero sync:', err);
      toast.error(err instanceof Error ? err.message : 'Failed to retry Xero reconciliation');
      throw err;
    }
  };

  const listTransactionXeroMatches = async (transactionId: string) => {
    if (!xeroAvailable) throw new Error('Xero is disconnected. Credit matching is unavailable.');
    const { data, error } = await supabase.functions.invoke('xero-sync', {
      body: { action: 'list-transaction-credit-matches', transactionId },
    });
    if (error) {
      throw new Error(await getSupabaseFunctionErrorMessage(error, 'Failed to load Xero credit matches'));
    }
    return data as {
      transactionId: string;
      contactId: string | null;
      memberName: string;
      candidates: Array<{
        id: string;
        kind: 'overpayment' | 'prepayment';
        amount: number;
        status: string;
        date: string | null;
        reference: string | null;
        exactAmount: boolean;
      }>;
    };
  };

  const matchTransactionToXeroCredit = async (transactionId: string, creditId: string, creditKind: 'overpayment' | 'prepayment') => {
    try {
      if (!xeroAvailable) throw new Error('Xero is disconnected. Credit matching is unavailable.');
      const { error } = await supabase.functions.invoke('xero-sync', {
        body: { action: 'match-transaction-credit', transactionId, creditId, creditKind },
      });
      if (error) throw new Error(await getSupabaseFunctionErrorMessage(error, 'Failed to match the top-up to Xero'));
      toast.success('Top-up linked to the matching Xero credit');
      await fetchAll();
    } catch (err) {
      console.error('Error matching transaction to Xero credit:', err);
      toast.error(err instanceof Error ? err.message : 'Failed to match top-up to Xero');
      throw err;
    }
  };

  const unlinkTransactionXeroCredit = async (transactionId: string) => {
    try {
      if (!xeroAvailable) throw new Error('Xero is disconnected. Credit matching is unavailable.');
      const { error } = await supabase.functions.invoke('xero-sync', {
        body: { action: 'unlink-transaction-credit-match', transactionId },
      });
      if (error) throw new Error(await getSupabaseFunctionErrorMessage(error, 'Failed to unlink the Xero match'));
      toast.success('Xero link removed from the top-up');
      await fetchAll();
    } catch (err) {
      console.error('Error unlinking transaction Xero credit:', err);
      toast.error(err instanceof Error ? err.message : 'Failed to unlink Xero match');
      throw err;
    }
  };

  return {
    transactions,
    unpaidFlights,
    pilotAccounts,
    loading,
    pilotAccountsLoading,
    pilotBalancesLoading,
    pilotBalancesWarning,
    refreshPilotBalances,
    checkPilotBalance,
    xeroConnected,
    stripeAvailable,
    xeroAvailable,
    accountXeroLinked,
    loadWarning: loadWarning ?? (includePilotAccounts ? balanceWarning : null),
    minimumPrepaidPack,
    addTopUp,
    createFlightPaymentCheckout,
    chargeFlightSavedCard,
    syncFlightInvoiceToXero,
    applyXeroPaymentsForFlight,
    applyPilotAccountPayment,
    verifyTransaction,
    rejectTransaction,
    retryTransactionXeroSync,
    listTransactionXeroMatches,
    matchTransactionToXeroCredit,
    unlinkTransactionXeroCredit,
    refetch: fetchAll,
  };
};
