import { useState } from 'react';
import { supabase } from '../lib/supabase';
import toast from 'react-hot-toast';
import { UserRole } from '../types';
import { useLatestEffect } from './useLatestEffect';

export interface FlightType {
  id: string;
  name: string;
  description: string;
  active: boolean;
  allowedRoles: UserRole[];
  displayOrder: number;
  forcedPaymentMethodId: string | null;
  groundSessionEnabled: boolean;
  groundSessionHourlyRate: number;
  xeroItemCode?: string | null;
  xeroAccountCode?: string | null;
}

export interface PaymentMethod {
  xeroAccountReference?: string | null;
  id: string;
  name: string;
  description: string;
  active: boolean;
  displayOrder: number;
  allowAccountTopup: boolean;
  isSystem?: boolean;
  systemKey?: string | null;
}

export interface AircraftRate {
  id: string;
  aircraftId: string;
  flightTypeId: string;
  chargeType: 'tach' | 'flat' | 'per_pax' | 'free' | 'not_used';
  soloRate: number;
  dualRate: number;
  flatSurcharge: number;
  weekendSurcharge: number;
  defaultPaymentMethodId: string | null;
  includedTaxes: number;
}

interface UseBillingSettingsOptions {
  enabled?: boolean;
  paymentMethodsOnly?: boolean;
  flightTypesOnly?: boolean;
}

export const useBillingSettings = (options: UseBillingSettingsOptions = {}) => {
  const enabled = options.enabled !== false;
  const paymentMethodsOnly = options.paymentMethodsOnly === true;
  const flightTypesOnly = options.flightTypesOnly === true;
  const [flightTypes, setFlightTypes] = useState<FlightType[]>([]);
  const [paymentMethods, setPaymentMethods] = useState<PaymentMethod[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useLatestEffect(() => {
    if (!enabled) {
      setLoading(false);
      return;
    }
    refetch();
  }, [enabled, paymentMethodsOnly, flightTypesOnly]);

  const fetchFlightTypes = async () => {
    try {
      const { data, error } = await supabase
        .from('flight_types')
        .select('*')
        .order('display_order');

      if (error) throw error;

      if (data) {
        setFlightTypes(data.map(ft => ({
          id: ft.id,
          name: ft.name,
          description: ft.description || '',
          active: ft.active !== false,
          allowedRoles: ft.allowed_roles || [],
          displayOrder: ft.display_order,
          forcedPaymentMethodId: ft.forced_payment_method_id ?? null,
          groundSessionEnabled: ft.ground_session_enabled ?? Number(ft.ground_session_hourly_rate ?? 0) > 0,
          groundSessionHourlyRate: Number(ft.ground_session_hourly_rate ?? 0),
          xeroItemCode: ft.xero_item_code ?? null,
          xeroAccountCode: ft.xero_account_code ?? null,
        })));
      }
    } catch (error) {
      console.error('Error fetching payment types:', error);
      setError(error instanceof Error ? error.message : 'Payment Types could not be loaded');
      toast.error('Failed to load Payment Types');
    }
  };

  const fetchPaymentMethods = async () => {
    try {
      const { data, error } = await supabase
        .from('payment_methods')
        .select('*')
        .order('display_order');

      if (error) throw error;

      if (data) {
        setPaymentMethods(data.map(pm => ({
          id: pm.id,
          name: pm.name,
          description: pm.description || '',
          active: pm.active !== false,
          displayOrder: pm.display_order,
          allowAccountTopup: pm.allow_account_topup !== false,
          isSystem: pm.is_system === true,
          xeroAccountReference: pm.xero_account_reference ?? null,
          systemKey: pm.system_key ?? null
        })));
      }
    } catch (error) {
      console.error('Error fetching payment methods:', error);
      setError(error instanceof Error ? error.message : 'Payment methods could not be loaded');
      toast.error('Failed to load payment methods');
    }
  };

  const addFlightType = async (name: string, allowedRoles: UserRole[]) => {
    try {
      const { data, error } = await supabase
        .from('flight_types')
        .insert({
          name,
          allowed_roles: allowedRoles,
          display_order: flightTypes.length
        })
        .select()
        .single();

      if (error) throw error;

      if (data) {
        setFlightTypes([...flightTypes, {
          id: data.id,
          name: data.name,
          description: data.description || '',
          active: data.active !== false,
          allowedRoles: data.allowed_roles || [],
          displayOrder: data.display_order,
          forcedPaymentMethodId: data.forced_payment_method_id ?? null,
          groundSessionEnabled: data.ground_session_enabled ?? Number(data.ground_session_hourly_rate ?? 0) > 0,
          groundSessionHourlyRate: Number(data.ground_session_hourly_rate ?? 0),
          xeroItemCode: data.xero_item_code ?? null,
          xeroAccountCode: data.xero_account_code ?? null,
        }]);
        toast.success('Payment type added');
      }
    } catch (error) {
      console.error('Error adding payment type:', error);
      toast.error('Failed to add payment type');
    }
  };

  const updateFlightType = async (id: string, updates: Partial<FlightType>) => {
    try {
      const dbUpdates: any = {};
      if (updates.name !== undefined) dbUpdates.name = updates.name;
      if (updates.description !== undefined) dbUpdates.description = updates.description;
      if (updates.active !== undefined) dbUpdates.active = updates.active;
      if (updates.allowedRoles !== undefined) dbUpdates.allowed_roles = updates.allowedRoles;
      if (updates.displayOrder !== undefined) dbUpdates.display_order = updates.displayOrder;
      if ('forcedPaymentMethodId' in updates) dbUpdates.forced_payment_method_id = updates.forcedPaymentMethodId ?? null;
      if ('groundSessionEnabled' in updates) dbUpdates.ground_session_enabled = updates.groundSessionEnabled === true;
      if ('groundSessionHourlyRate' in updates) dbUpdates.ground_session_hourly_rate = Number(updates.groundSessionHourlyRate ?? 0);
      if ('xeroItemCode' in updates) dbUpdates.xero_item_code = updates.xeroItemCode?.trim() || null;
      if ('xeroAccountCode' in updates) dbUpdates.xero_account_code = updates.xeroAccountCode?.trim() || null;

      const { error } = await supabase
        .from('flight_types')
        .update(dbUpdates)
        .eq('id', id);

      if (error) throw error;

      setFlightTypes(flightTypes.map(ft =>
        ft.id === id ? { ...ft, ...updates } : ft
      ));
      toast.success('Payment type updated');
    } catch (error) {
      console.error('Error updating payment type:', error);
      toast.error('Failed to update payment type');
    }
  };

  const deleteFlightType = async (id: string) => {
    try {
      const { error } = await supabase
        .from('flight_types')
        .delete()
        .eq('id', id);

      if (error) throw error;

      setFlightTypes(flightTypes.filter(ft => ft.id !== id));
      toast.success('Payment type deleted');
    } catch (error) {
      console.error('Error deleting payment type:', error);
      toast.error('Failed to delete payment type');
    }
  };

  const addPaymentMethod = async (name: string) => {
    try {
      const { data, error } = await supabase
        .from('payment_methods')
        .insert({
          name,
          display_order: paymentMethods.length
        })
        .select()
        .single();

      if (error) throw error;

      if (data) {
        setPaymentMethods([...paymentMethods, {
          id: data.id,
          name: data.name,
          description: data.description || '',
          active: data.active !== false,
          displayOrder: data.display_order,
          allowAccountTopup: data.allow_account_topup !== false,
          isSystem: data.is_system === true,
          systemKey: data.system_key ?? null
        }]);
        toast.success('Payment method added');
      }
    } catch (error) {
      console.error('Error adding payment method:', error);
      toast.error('Failed to add payment method');
    }
  };

  const updatePaymentMethod = async (id: string, updates: Partial<PaymentMethod>) => {
    try {
      const dbUpdates: any = {};
      if (updates.xeroAccountReference !== undefined) dbUpdates.xero_account_reference = updates.xeroAccountReference?.trim() || null;

      if (updates.name !== undefined) dbUpdates.name = updates.name;
      if (updates.description !== undefined) dbUpdates.description = updates.description;
      if (updates.active !== undefined) dbUpdates.active = updates.active;
      if (updates.displayOrder !== undefined) dbUpdates.display_order = updates.displayOrder;
      if (updates.allowAccountTopup !== undefined) dbUpdates.allow_account_topup = updates.allowAccountTopup;
      if (updates.isSystem !== undefined) dbUpdates.is_system = updates.isSystem;
      if (updates.systemKey !== undefined) dbUpdates.system_key = updates.systemKey;

      const { error } = await supabase
        .from('payment_methods')
        .update(dbUpdates)
        .eq('id', id);

      if (error) throw error;

      setPaymentMethods(paymentMethods.map(pm =>
        pm.id === id ? { ...pm, ...updates } : pm
      ));
      toast.success('Payment method updated');
    } catch (error) {
      console.error('Error updating payment method:', error);
      toast.error('Failed to update payment method');
    }
  };

  const deletePaymentMethod = async (id: string) => {
    try {
      const { error } = await supabase
        .from('payment_methods')
        .delete()
        .eq('id', id);

      if (error) throw error;

      setPaymentMethods(paymentMethods.filter(pm => pm.id !== id));
      toast.success('Payment method deleted');
    } catch (error) {
      console.error('Error deleting payment method:', error);
      toast.error('Failed to delete payment method');
    }
  };

  const saveBillingSettings = async (nextFlightTypes: FlightType[], nextPaymentMethods: PaymentMethod[]) => {
    if (error) throw new Error('Billing settings must load successfully before they can be changed.');
    try {
      const originalFlightTypeIds = new Set(flightTypes.map(item => item.id));
      const originalPaymentMethodIds = new Set(paymentMethods.map(item => item.id));

      const paymentMethodIdMap = new Map<string, string>();
      const validPaymentMethods = nextPaymentMethods.filter(method => method.name.trim());

      for (const [index, method] of validPaymentMethods.entries()) {
        const dbMethod = {
          name: method.systemKey === 'stripe_card'
            ? 'Stripe Card Payment'
            : method.systemKey === 'pilot_account'
              ? 'Pilot Account'
              : method.name.trim(),
          description: method.description?.trim() || null,
          active: method.active,
          xero_account_reference: method.xeroAccountReference?.trim() || null,
          allow_account_topup: method.allowAccountTopup !== false,
          display_order: index + 1,
          is_system: method.isSystem === true,
          system_key: method.systemKey || null,
          updated_at: new Date().toISOString(),
        };
        const { data, error } = originalPaymentMethodIds.has(method.id)
          ? await supabase.from('payment_methods').update(dbMethod).eq('id', method.id).select().single()
          : await supabase.from('payment_methods').insert(dbMethod).select().single();
        if (error) throw error;
        if (data) paymentMethodIdMap.set(method.id, data.id);
      }

      const activePaymentMethodIds = new Set(validPaymentMethods.map(method => originalPaymentMethodIds.has(method.id) ? method.id : null).filter(Boolean));
      const removedPaymentMethodIds = [...originalPaymentMethodIds].filter(id => !activePaymentMethodIds.has(id));
      if (removedPaymentMethodIds.length > 0) {
        const { error } = await supabase
          .from('payment_methods')
          .update({ active: false, updated_at: new Date().toISOString() })
          .in('id', removedPaymentMethodIds);
        if (error) throw error;
      }

      const validFlightTypes = nextFlightTypes.filter(type => type.name.trim());
      const flightTypeIdMap = new Map<string, string>();

      for (const [index, type] of validFlightTypes.entries()) {
        const forcedPaymentMethodId = type.forcedPaymentMethodId
          ? paymentMethodIdMap.get(type.forcedPaymentMethodId) || type.forcedPaymentMethodId
          : null;
        const dbType = {
          name: type.name.trim(),
          description: type.description?.trim() || null,
          active: type.active,
          allowed_roles: type.allowedRoles,
          display_order: index + 1,
          forced_payment_method_id: forcedPaymentMethodId,
          ground_session_enabled: type.groundSessionEnabled === true,
          ground_session_hourly_rate: Number(type.groundSessionHourlyRate ?? 0),
          xero_item_code: type.xeroItemCode?.trim() || null,
          xero_account_code: type.xeroAccountCode?.trim() || null,
          updated_at: new Date().toISOString(),
        };
        const { data, error } = originalFlightTypeIds.has(type.id)
          ? await supabase.from('flight_types').update(dbType).eq('id', type.id).select('id').single()
          : await supabase.from('flight_types').insert(dbType).select('id').single();
        if (error) throw error;
        if (data?.id) flightTypeIdMap.set(type.id, data.id);
      }

      const activeFlightTypeIds = new Set(validFlightTypes.map(type => originalFlightTypeIds.has(type.id) ? type.id : null).filter(Boolean));
      const removedFlightTypeIds = [...originalFlightTypeIds].filter(id => !activeFlightTypeIds.has(id));
      if (removedFlightTypeIds.length > 0) {
        const { error } = await supabase
          .from('flight_types')
          .update({ active: false, updated_at: new Date().toISOString() })
          .in('id', removedFlightTypeIds);
        if (error) throw error;
      }

      await refetch();
      toast.success('Billing settings saved');
      return { flightTypeIdMap, paymentMethodIdMap };
    } catch (error) {
      console.error('Error saving billing settings:', error);
      toast.error('Failed to save billing settings');
      throw error;
    }
  };

  const refetch = async () => {
    if (!enabled) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    if (paymentMethodsOnly) {
      await fetchPaymentMethods();
    } else if (flightTypesOnly) {
      await fetchFlightTypes();
    } else {
      await Promise.all([fetchFlightTypes(), fetchPaymentMethods()]);
    }
    setLoading(false);
  };

  return {
    flightTypes,
    paymentMethods,
    loading,
    error,
    addFlightType,
    updateFlightType,
    deleteFlightType,
    addPaymentMethod,
    updatePaymentMethod,
    deletePaymentMethod,
    saveBillingSettings,
    refetch
  };
};
