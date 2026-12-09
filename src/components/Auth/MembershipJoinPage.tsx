import { PhoneInput } from '../common/PhoneNumber';
import { formatPhoneNumber } from '../../utils/phoneNumbers';
import { mergeVerifiedVisitorHistory } from '../../lib/mergeVerifiedVisitorHistory';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronLeft, ChevronRight, Loader2, Lock, Mail, Plane, ShieldCheck } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import { publicSupabaseKey, publicSupabaseUrl, supabase } from '../../lib/supabase';
import { MembershipDocumentLinks } from '../Membership/MembershipDocumentLinks';
import { TurnstileWidget } from './TurnstileWidget';
import { AddressAutocomplete } from '../common/AddressAutocomplete';
import { useMembershipDocuments } from '../../hooks/useMembershipDocuments';
import { membershipDocumentsAreReady } from '../../utils/membershipDocumentRules';
import { PRIVACY_NOTICE_VERSION } from '../../utils/privacyNotice';
import { useAuth } from '../../context/AuthContext';
import { useFinancialProviders } from '../../context/financialProviderState';
import {
  buildPortalSignupMetadata,
  getPortalSignupSteps,
  type PortalSignupIntent,
} from '../../utils/portalSignup';
import {
  isExistingAccountSignupError,
  requestPendingAccountSetup,
} from '../../utils/pendingAccountSetup';
import { isUnder18On } from '../../utils/membershipChangeRules';

type PaymentMethod = 'becs' | 'invoice' | 'card';
const turnstileEnabled = Boolean(import.meta.env.VITE_TURNSTILE_SITE_KEY);

interface PublicMembershipClass {
  code: string;
  name: string;
  description: string;
  annualFee: number;
  hasVotingRights: boolean;
  canSelfBookAircraft: boolean;
}

const fallbackClasses: PublicMembershipClass[] = [
  { code: 'full', name: 'Full', description: 'Voting membership', annualFee: 150, hasVotingRights: true, canSelfBookAircraft: true },
  { code: 'junior', name: 'Junior', description: 'For applicants under 18', annualFee: 75, hasVotingRights: false, canSelfBookAircraft: true },
  { code: 'affiliate', name: 'Affiliate', description: 'Non-voting affiliate membership', annualFee: 45, hasVotingRights: false, canSelfBookAircraft: true },
];

interface MembershipJoinPageProps {
  intent: PortalSignupIntent;
}

export const MembershipJoinPage: React.FC<MembershipJoinPageProps> = ({ intent }) => {
  const navigate = useNavigate();
  const { user, isLoading: authLoading, refreshUser } = useAuth();
  const { capabilities: financialProviders } = useFinancialProviders();
  const prefilledUserId = useRef<string | null>(null);
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const [complete, setComplete] = useState<'confirm-email' | 'account-created' | 'membership-submitted' | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  const [sameAddress, setSameAddress] = useState(true);
  const [accepted, setAccepted] = useState(false);
  const [privacyAccepted, setPrivacyAccepted] = useState(false);
  const [guardianConsent, setGuardianConsent] = useState(false);
  const [authorityAccepted, setAuthorityAccepted] = useState(false);
  const [scholarshipEnabled, setScholarshipEnabled] = useState(false);
  const [scholarshipAmount, setScholarshipAmount] = useState(5);
  const [membershipClasses, setMembershipClasses] = useState<PublicMembershipClass[]>(fallbackClasses);
  const [scholarshipSettings, setScholarshipSettings] = useState({
    available: true,
    defaultAmount: 5,
    minimumAmount: 0.01,
  });
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('invoice');
  const [quote,setQuote]=useState<{fee:number;donation:number;total:number;yearEnd:string;enabled:boolean}|null>(null);
  const [quoteError,setQuoteError]=useState('');
  const [existingApplication,setExistingApplication]=useState(false);
  const [autoRenew, setAutoRenew] = useState(false);
  const [captchaToken, setCaptchaToken] = useState('');
  const [form, setForm] = useState({
    membershipClass: 'full', name: '', email: '', phone: '', password: '', confirmPassword: '',
    dateOfBirth: '', residentialAddress: '', serviceAddress: '', guardianName: '',
  });
  const {
    documents: membershipDocuments,
    loading: membershipDocumentsLoading,
    error: membershipDocumentsError,
  } = useMembershipDocuments({ currentOnly: true, acknowledgementOnly: true });
  const membershipDocumentsReady = membershipDocumentsAreReady(
    membershipDocuments,
    membershipDocumentsLoading,
    membershipDocumentsError,
  );
  const wantsMembership = Boolean(user) || intent === 'membership';
  const steps = useMemo(
    () => getPortalSignupSteps(wantsMembership ? 'membership' : 'portal'),
    [wantsMembership],
  );
  const detailsStep = wantsMembership ? 1 : 0;
  const finalStep = steps.length - 1;
  const availablePaymentMethods: PaymentMethod[] = ['invoice'];

  useEffect(() => {
    if (availablePaymentMethods.length > 0 && !availablePaymentMethods.includes(paymentMethod)) {
      setPaymentMethod(availablePaymentMethods[0]);
      setAutoRenew(false);
      setAuthorityAccepted(false);
    }
  }, [availablePaymentMethods, paymentMethod]);

  useEffect(() => {
    let cancelled = false;
    const loadMembershipConfiguration = async () => {
      const { data, error } = await supabase.rpc('get_public_membership_configuration');
      if (cancelled) return;
      if (error) {
        console.error('Failed to load public membership configuration:', error);
        return;
      }
      const configuration = data as {
        classes?: PublicMembershipClass[];
        scholarship?: { available?: boolean; defaultAmount?: number; minimumAmount?: number };
      } | null;
      const nextClasses = Array.isArray(configuration?.classes)
        ? configuration.classes.map(item => ({
            ...item,
            annualFee: Number(item.annualFee || 0),
          }))
        : [];
      if (nextClasses.length > 0) {
        setMembershipClasses(nextClasses);
        setForm(current => nextClasses.some(item => item.code === current.membershipClass)
          ? current
          : { ...current, membershipClass: nextClasses[0].code });
      }
      const defaultAmount = Math.max(0.01, Number(configuration?.scholarship?.defaultAmount ?? 5));
      const minimumAmount = Math.max(0.01, Number(configuration?.scholarship?.minimumAmount ?? 0.01));
      setScholarshipSettings({
        available: configuration?.scholarship?.available !== false,
        defaultAmount,
        minimumAmount,
      });
      setScholarshipEnabled(current => configuration?.scholarship?.available === false ? false : current);
      setScholarshipAmount(defaultAmount);
    };
    void loadMembershipConfiguration();
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (!user || prefilledUserId.current === user.id) return;
    let saved: Partial<typeof form> = {};
    try{saved=JSON.parse(sessionStorage.getItem(`membership-application-draft:${user.id}`)||'{}');}catch{ /* This optional value could not be read. */ }
    setForm(current => ({
      ...current,
      name: user.name || '',
      phone: formatPhoneNumber(user.mobilePhone),
      dateOfBirth: user.dateOfBirth ? new Date(user.dateOfBirth).toISOString().slice(0, 10) : '',
      residentialAddress: user.address || '',
      serviceAddress: user.address || '',
      ...saved, password:'',confirmPassword:'',email:user.email||'',
    }));
    setSameAddress(true);
    prefilledUserId.current = user.id;
  }, [user]);

  useEffect(()=>{
    if(!user)return;
    let cancelled=false;
    setQuote(null);setQuoteError('');
    const timeout=window.setTimeout(()=>{void supabase.rpc('membership_application_quote',{p_class_code:form.membershipClass,p_donation:scholarshipEnabled?scholarshipAmount:0}).then(({data,error})=>{if(cancelled)return;if(error)setQuoteError('Could not confirm the membership fee. Please refresh before submitting.');else setQuote(data);});},250);
    return()=>{cancelled=true;window.clearTimeout(timeout);};
  },[user?.id,form.membershipClass,scholarshipEnabled,scholarshipAmount]);
  useEffect(()=>{
    if(!user)return;
    void Promise.all([supabase.from('membership_applications').select('id').eq('user_id',user.id).eq('status','pending').limit(1),supabase.from('club_memberships').select('id').eq('user_id',user.id).eq('legal_status','current').limit(1)]).then(results=>{if(results.some(r=>r.data?.length))setExistingApplication(true);});
  },[user?.id]);
  useEffect(()=>{
    if(!user||prefilledUserId.current!==user.id||complete)return;
    const {password,confirmPassword,...safe}=form;
    try{sessionStorage.setItem(`membership-application-draft:${user.id}`,JSON.stringify(safe));}catch{ /* This optional value could not be read. */ }
  },[form,user?.id,complete]);

  const isUnder18 = useMemo(() => {
    return isUnder18On(form.dateOfBirth);
  }, [form.dateOfBirth]);
  const availableMembershipClasses = useMemo(
    () => membershipClasses.filter(item => (
      item.code === 'junior'
        ? isUnder18
        : !(item.code === 'full' && isUnder18)
    )),
    [isUnder18, membershipClasses],
  );

  useEffect(() => {
    if (availableMembershipClasses.some(item => item.code === form.membershipClass)) return;
    const preferredClass = availableMembershipClasses.find(item => item.code === (isUnder18 ? 'junior' : 'full'))
      ?? availableMembershipClasses[0];
    setForm(current => ({ ...current, membershipClass: preferredClass?.code ?? '' }));
  }, [availableMembershipClasses, form.membershipClass, isUnder18]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const outcome = params.get('payment_setup');
    if (outcome === 'success') {
      setComplete('membership-submitted');
      toast.success('Payment method securely saved');
    } else if (outcome === 'cancelled') {
      setStep(3);
      toast('Payment setup was cancelled. No money was transferred.', { icon: 'ℹ️' });
    }
  }, []);

  const update = (key: keyof typeof form, value: string) => setForm(current => ({ ...current, [key]: value }));

  const validateStep = () => {
    if (step === 0 && wantsMembership) {
      if (!form.dateOfBirth) {
        toast.error('Enter your date of birth so the club can confirm the correct membership class');
        return false;
      }
      if (form.membershipClass === 'junior' && !isUnder18) {
        toast.error('Junior membership requires a date of birth showing the applicant is under 18');
        return false;
      }
      if (form.membershipClass === 'full' && isUnder18) {
        toast.error('Full membership is not available to applicants under 18');
        return false;
      }
    }
    if (step === detailsStep) {
      if (!form.name.trim() || !form.email.trim()) {
        toast.error('Complete the required contact and account details');
        return false;
      }
      if (wantsMembership && (!form.residentialAddress.trim() || (!sameAddress && !form.serviceAddress.trim()))) {
        toast.error('Complete the required membership contact details');
        return false;
      }
      if (!user && form.password.length < 12) {
        toast.error('Password must be at least 12 characters');
        return false;
      }
      if (!user && form.password !== form.confirmPassword) {
        toast.error('Passwords do not match');
        return false;
      }
      if (wantsMembership && isUnder18 && (!form.guardianName.trim() || !guardianConsent)) {
        toast.error('A guardian name and consent are required for applicants under 18');
        return false;
      }
    }
    const isPrivacyStep = wantsMembership ? step === 2 : step === detailsStep;
    if (isPrivacyStep && !privacyAccepted) {
      toast.error('Please accept the portal privacy notice');
      return false;
    }
    if (step === 2 && wantsMembership && (!accepted || !membershipDocumentsReady)) {
      toast.error('Please accept the membership agreements');
      return false;
    }
    return true;
  };

  const startPaymentSetup = async () => {
    if (financialProviders.billingActionsEnabled !== true || !(paymentMethod === 'invoice'
      ? financialProviders.xero.postingAvailable
      : financialProviders.stripe.paymentsAvailable)) return false;
    const { data, error } = await supabase.functions.invoke('membership-payment-setup', {
      body: {
        action: 'save', paymentMethod, autoRenew: paymentMethod === 'invoice' ? false : autoRenew,
        scholarshipContributionEnabled: scholarshipEnabled,
        scholarshipContributionAmount: scholarshipEnabled ? scholarshipAmount : scholarshipSettings.defaultAmount,
        authorityAccepted: paymentMethod === 'invoice' ? false : authorityAccepted,
        successUrl: `${window.location.origin}/membership-join?payment_setup=success`,
        cancelUrl: `${window.location.origin}/membership-join?payment_setup=cancelled`,
      },
    });
    if (error || data?.error) {
      console.warn('Membership payment preference could not be saved:', error || data.error);
      toast.error('Could not save the payment preference. Open Membership to try again.');
      return false;
    }
    if (data?.checkoutUrl) {
      window.location.assign(data.checkoutUrl);
      return true;
    }
    return false;
  };

  const submit = async () => {
    if (!validateStep()) return;
    if (
      wantsMembership &&
      scholarshipEnabled &&
      (!Number.isFinite(scholarshipAmount) || scholarshipAmount < scholarshipSettings.minimumAmount)
    ) {
      toast.error(`Enter a scholarship contribution of at least $${scholarshipSettings.minimumAmount.toFixed(2)}`);
      return;
    }
    if (
      wantsMembership &&
      financialProviders.stripe.paymentsAvailable &&
      paymentMethod !== 'invoice' &&
      !authorityAccepted
    ) {
      toast.error('Accept the payment authority before continuing');
      return;
    }
    if (!user && turnstileEnabled && !captchaToken) {
      toast.error('Complete the quick security check before submitting');
      return;
    }
    setBusy(true);
    try {
      if (user) {
        await mergeVerifiedVisitorHistory(user.id);
        if(!quote || quoteError)throw new Error('Wait for the membership total before submitting.');
        const {error:applicationError}=await supabase.rpc('submit_membership_application_with_invoice',{p_application:{
          classCode:form.membershipClass,name:form.name.trim(),phone:form.phone.trim(),address:form.residentialAddress.trim(),serviceAddress:sameAddress?form.residentialAddress.trim():form.serviceAddress.trim(),dateOfBirth:form.dateOfBirth,guardianName:form.guardianName.trim(),guardianConsent,accepted,privacyAccepted,privacyVersion:PRIVACY_NOTICE_VERSION,documentIds:membershipDocuments.map(d=>d.id),donation:scholarshipEnabled?scholarshipAmount:0,expectedTotal:quote.total
        }});
        if (applicationError) throw applicationError;
        try {
          await refreshUser();
        } catch (refreshError) {
          console.warn('Membership application saved, but the refreshed profile could not be loaded:', refreshError);
        }
        sessionStorage.removeItem(`membership-application-draft:${user.id}`);
        setComplete('membership-submitted');
        return;
      }

      const { data, error } = await supabase.auth.signUp({
        email: form.email.trim().toLowerCase(),
        password: form.password,
        options: {
          captchaToken: captchaToken || undefined,
          data: buildPortalSignupMetadata({
            intent: wantsMembership ? 'membership' : 'portal',
            name: form.name,
            phone: form.phone,
            privacyNoticeVersion: PRIVACY_NOTICE_VERSION,
            membership: wantsMembership ? {
              membershipClass: form.membershipClass,
              dateOfBirth: form.dateOfBirth,
              residentialAddress: form.residentialAddress,
              serviceAddress: sameAddress ? form.residentialAddress : form.serviceAddress,
              guardianName: form.guardianName,
              guardianConsent,
              paymentMethod: financialProviders.financeEnabled ? paymentMethod : null,
              autoRenew: financialProviders.stripe.paymentsAvailable && paymentMethod !== 'invoice' && autoRenew,
              scholarshipEnabled,
              scholarshipAmount: scholarshipEnabled ? scholarshipAmount : scholarshipSettings.defaultAmount,
              documentIds: membershipDocuments.map(document => document.id),
            } : undefined,
          }),
          emailRedirectTo: `${window.location.origin}/membership-join`,
        },
      });
      if (error) {
        if (!isExistingAccountSignupError(error)) throw error;
        await requestPendingAccountSetup({
          email: form.email,
          redirectTo: `${window.location.origin}/reset-password`,
          supabaseUrl: publicSupabaseUrl,
          supabaseKey: publicSupabaseKey,
        });
        setComplete('confirm-email');
        return;
      }
      if (!data.session) {
        await requestPendingAccountSetup({
          email: form.email,
          redirectTo: `${window.location.origin}/reset-password`,
          supabaseUrl: publicSupabaseUrl,
          supabaseKey: publicSupabaseKey,
        });
        setComplete('confirm-email');
        return;
      }
      if (!wantsMembership) {
        setComplete('account-created');
        return;
      }
      const redirected = await startPaymentSetup();
      if (!redirected) setComplete('membership-submitted');
    } catch (error) {
      console.error('Membership signup failed:', error);
      toast.error(error instanceof Error ? error.message : 'Membership signup could not be completed');
    } finally {
      setBusy(false);
    }
  };

  if (authLoading) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-slate-950 text-white">
        <div className="flex items-center gap-3 text-sm font-semibold"><Loader2 className="h-5 w-5 animate-spin" /> Loading your account…</div>
      </main>
    );
  }

  if(existingApplication&&!complete)return <main className="min-h-screen bg-slate-950 p-6"><section className="mx-auto max-w-lg space-y-4 rounded-2xl bg-white p-6"><h1 className="text-xl font-bold">Your membership is already in the portal</h1><p>View your existing application or membership instead of submitting another.</p><button onClick={()=>navigate('/membership')} className="rounded-lg bg-blue-700 px-4 py-3 text-white">View my membership</button></section></main>;
  if (complete) {
    const membershipCompleted = complete === 'membership-submitted';
    return (
      <main className="min-h-screen bg-slate-950 px-4 py-12 text-slate-900">
        <section className="mx-auto max-w-xl rounded-3xl bg-white p-7 shadow-2xl sm:p-10">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-100"><Check className="h-7 w-7 text-emerald-700" /></div>
          <h1 className="mt-5 text-center text-2xl font-bold">
            {complete === 'confirm-email'
              ? 'Check your email'
              : membershipCompleted
                ? 'Application submitted'
                : 'Portal account created'}
          </h1>
          <p className="mt-3 text-center text-sm leading-6 text-slate-600">
            {complete === 'confirm-email'
              ? 'If this address can be activated, an email is on its way. New accounts receive a confirmation link; accounts already added by the club receive a verification link to choose a password. If you already use the portal, sign in with this same email or reset your password. Your existing account, membership and records will be kept.'
              : membershipCompleted
                ? 'Your application has been received. We will prepare and email your membership invoice shortly. Payment does not approve your application; membership approval remains a separate step.'
                : 'Your account is ready. You have not applied for club membership and no membership payment will be taken.'}
          </p>
          <div className="mt-6 rounded-2xl bg-blue-50 p-4 text-sm leading-6 text-blue-950">
            {complete === 'confirm-email' && wantsMembership
              ? 'After activation, sign in and open Membership to confirm or finish your application and payment setup.'
              : wantsMembership
              ? 'You can use the portal to manage your profile and follow your application. Where your membership includes aircraft self-booking, it becomes available once membership has commenced and the fee is paid or waived.'
              : 'You can manage your profile and use the portal features available to your account. You can apply for club membership later from the Membership tab.'}
          </div>
          <button type="button" onClick={() => navigate(membershipCompleted || user ? '/membership' : '/')} className="mt-6 w-full rounded-xl bg-slate-950 px-4 py-3 text-sm font-semibold text-white hover:bg-blue-950">
            {complete === 'confirm-email' ? 'Return to sign in' : 'Open the portal'}
          </button>
        </section>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-gradient-to-br from-slate-950 via-blue-950 to-sky-900 px-4 py-7 sm:py-12">
      <div className="mx-auto max-w-3xl">
        <div className="mb-6 text-center text-white">
          <Plane className="mx-auto h-9 w-9" />
          <p className="mt-3 text-xs font-semibold uppercase tracking-[0.25em] text-sky-200">Bendigo Flying Club</p>
          <h1 className="mt-2 text-3xl font-bold">
            {user ? 'Apply for club membership' : wantsMembership ? 'Join Bendigo Flying Club' : 'Create your portal account'}
          </h1>
          <p className="mt-2 text-sm text-blue-100">
            {user
              ? `Applying as ${user.name}`
              : wantsMembership
                ? 'Use your existing portal account, or create one if you are new. Matching visitor history will be linked after your email is verified.'
                : 'First create and verify your portal account. Then review and submit your membership application. Already have an account? Sign in instead.'}
          </p>
        </div>

        <section className="rounded-3xl bg-white p-5 shadow-2xl sm:p-8">
          {steps.length > 1 && <ol className="grid gap-2" style={{ gridTemplateColumns: `repeat(${steps.length}, minmax(0, 1fr))` }} aria-label="Signup progress">
              {steps.map((label, index) => (
                <li key={label} aria-current={index === step ? 'step' : undefined} className={`border-t-4 pt-2 text-center text-[11px] font-semibold sm:text-xs ${index <= step ? 'border-blue-700 text-blue-800' : 'border-slate-300 text-slate-600'}`}>
                  <span className="hidden sm:inline">{index + 1}. </span>{label}
                </li>
              ))}
            </ol>}

          <div className="mt-7 min-h-[390px]">
            {step === 0 && wantsMembership && <div>
              <h2 className="text-xl font-bold">Choose your membership</h2>
              <p className="mt-1 text-sm text-slate-600">Fees are annual, include GST and the first year is prorated to 30 June when you apply.</p>
              <label className="mt-5 block text-sm font-medium">Date of birth <span className="text-red-600">*</span>
                <input required type="date" autoComplete="bday" value={form.dateOfBirth} onChange={e => update('dateOfBirth', e.target.value)} className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-3" />
                <span className="mt-1 block text-xs font-normal text-slate-500">
                  {isUnder18 ? 'Full membership is not available to applicants under 18.' : 'Junior membership appears only for applicants under 18.'}
                </span>
              </label>
              <div className="mt-5 grid gap-3 sm:grid-cols-3">
                {availableMembershipClasses.map(item => <button key={item.code} type="button" onClick={() => update('membershipClass', item.code)} className={`rounded-2xl border-2 p-4 text-left transition ${form.membershipClass === item.code ? 'border-blue-600 bg-blue-50' : 'border-slate-200 hover:border-blue-300'}`}>
                  <span className="block font-bold">{item.name}</span><span className="mt-1 block text-2xl font-bold">${item.annualFee}<span className="text-xs font-normal text-slate-600">/year</span></span><span className="mt-2 block text-xs text-slate-600">{item.description}</span><span className="mt-2 block text-[11px] font-semibold text-blue-800">{[item.hasVotingRights ? 'Voting rights' : 'Non-voting', item.canSelfBookAircraft ? 'Aircraft self-booking included' : 'No aircraft self-booking'].join(' · ')}</span>
                </button>)}
              </div>
              <p className="mt-5 rounded-xl bg-slate-50 p-3 text-xs leading-5 text-slate-600">Life membership is awarded by the club and is not available through online signup. RAAus membership is separate from club membership.</p>
            </div>}

            {step === detailsStep && <div>
              <h2 className="text-xl font-bold">{wantsMembership ? 'Tell us about you' : 'Your details'}</h2>
              {user && <div className="mt-3 flex items-start gap-2 rounded-xl border border-blue-200 bg-blue-50 p-3 text-xs leading-5 text-blue-900"><Check className="mt-0.5 h-4 w-4 shrink-0" /><span>Your portal details are prefilled. Changes to your name, mobile, date of birth or residential address will be saved to your profile when you submit this application.</span></div>}
              <div className="mt-4 grid gap-4 sm:grid-cols-2">
                <label className="text-sm font-medium sm:col-span-2">Full name *<input autoComplete="name" value={form.name} onChange={e => update('name', e.target.value)} className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-3" /></label>
                <label className="text-sm font-medium">Email *<span className="relative mt-1 block"><input type="email" autoComplete="email" value={form.email} readOnly={Boolean(user)} onChange={e => !user && update('email', e.target.value)} className={`w-full rounded-xl border border-slate-300 px-3 py-3 ${user ? 'bg-slate-100 pr-10 text-slate-600' : ''}`} />{user && <Lock aria-label="Login email cannot be changed here" className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />}</span>{user && <span className="mt-1 block text-xs font-normal text-slate-500">This is your verified login email and cannot be changed here.</span>}</label>
                <label className="text-sm font-medium">Mobile<PhoneInput autoComplete="mobile tel" value={form.phone} onValueChange={value => update('phone', value)} className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-3" /></label>
                {!user && <><label className="text-sm font-medium">Password *<input type={showPassword ? 'text' : 'password'} autoComplete="new-password" minLength={12} value={form.password} onChange={e => update('password', e.target.value)} className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-3" /><span className="mt-1 block text-xs font-normal text-slate-500">Use at least 12 characters.</span></label>
                <label className="text-sm font-medium">Confirm password *<input type={showPassword ? 'text' : 'password'} autoComplete="new-password" value={form.confirmPassword} onChange={e => update('confirmPassword', e.target.value)} className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-3" /></label>
                <label className="flex items-center gap-2 text-xs sm:col-span-2"><input type="checkbox" checked={showPassword} onChange={e => setShowPassword(e.target.checked)} /> Show password</label></>}
                {wantsMembership && <>
                  <label className="text-sm font-medium sm:col-span-2">Residential address *
                    <AddressAutocomplete required value={form.residentialAddress} onChange={value => update('residentialAddress', value)} className="mt-1" />
                  </label>
                  <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" checked={sameAddress} onChange={e => setSameAddress(e.target.checked)} /> Use this address for formal notices</label>
                  {!sameAddress && <label className="text-sm font-medium sm:col-span-2">Address for formal notices *
                    <AddressAutocomplete required value={form.serviceAddress} onChange={value => update('serviceAddress', value)} className="mt-1" placeholder="Start typing your address for formal notices" autoComplete="street-address" />
                  </label>}
                  {isUnder18 && <><label className="text-sm font-medium">Parent or guardian name *<input value={form.guardianName} onChange={e => update('guardianName', e.target.value)} className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-3" /></label><label className="flex items-center gap-2 self-end pb-3 text-sm"><input type="checkbox" checked={guardianConsent} onChange={e => setGuardianConsent(e.target.checked)} /> Guardian consent provided</label></>}
                </>}
              </div>
              {!wantsMembership && <>
                <label className="mt-5 flex items-start gap-3 rounded-2xl border border-slate-200 p-4 text-sm leading-6 text-slate-800">
                  <input required type="checkbox" checked={privacyAccepted} onChange={e => setPrivacyAccepted(e.target.checked)} className="mt-1 h-4 w-4" />
                  <span>I have read the <a href="/privacy" target="_blank" rel="noreferrer" className="font-semibold text-blue-700 underline">portal privacy notice</a> and understand how my information is used for membership, bookings, safety, training, accounting and portal security.</span>
                </label>
                <p className="mt-4 text-xs leading-5 text-slate-600">This creates a portal account only. It does not create a membership application or payment obligation.</p>
                {!user && <div className="mt-4"><TurnstileWidget onToken={setCaptchaToken} /></div>}
              </>}
            </div>}

            {step === 2 && wantsMembership && <div>
              <ShieldCheck className="h-9 w-9 text-blue-600" />
              <h2 className="mt-3 text-xl font-bold">Membership agreements</h2>
              <p className="mt-2 text-sm leading-6 text-slate-600">Please read the club documents. Your acknowledgement is stored with the application.</p>
              <div className="mt-4 rounded-2xl border border-slate-200 p-4"><MembershipDocumentLinks documents={membershipDocuments} loading={membershipDocumentsLoading} error={membershipDocumentsError} /></div>
              <label className="mt-5 flex items-start gap-3 rounded-2xl border border-blue-200 bg-blue-50 p-4 text-sm leading-6 text-blue-950"><input type="checkbox" disabled={!membershipDocumentsReady} checked={accepted} onChange={e => setAccepted(e.target.checked)} className="mt-1 h-4 w-4 disabled:opacity-50" /><span>I support the purposes of Bendigo Flying Club, accept the member guarantee, and confirm I have read and agree to each current membership document listed above. The document versions and my acknowledgement will be retained with my application.</span></label>
              <label className="mt-3 flex items-start gap-3 rounded-2xl border border-slate-200 p-4 text-sm leading-6 text-slate-800"><input type="checkbox" checked={privacyAccepted} onChange={e => setPrivacyAccepted(e.target.checked)} className="mt-1 h-4 w-4" /><span>I have read the <a href="/privacy" target="_blank" rel="noreferrer" className="font-semibold text-blue-700 underline">portal privacy notice</a> and understand how my information is used for membership, bookings, safety, training, accounting and portal security.</span></label>
              <p className="mt-4 text-xs leading-5 text-slate-600">Membership commences when approved at a committee meeting, or automatically 30 days after a complete application is submitted. Your portal account can be used as soon as it is activated.</p>
            </div>}

            {step === 3 && wantsMembership && <div>
              <h2 className="text-xl font-bold">Review your membership application</h2>
              <p className="mt-2 text-sm leading-6 text-slate-600">Submitting prepares a membership invoice and emails it to your verified address. No card is charged and no automatic payment authority is created. Payment and membership approval are separate.</p>
              {quote ? <dl className="mt-4 space-y-2 rounded-2xl bg-blue-50 p-4 text-sm text-blue-950"><div className="flex justify-between"><dt>Membership fee (prorated)</dt><dd>${Number(quote.fee).toFixed(2)}</dd></div><div className="flex justify-between"><dt>Scholarship contribution</dt><dd>${Number(quote.donation).toFixed(2)}</dd></div><div className="flex justify-between border-t border-blue-200 pt-2 font-bold"><dt>Total invoice</dt><dd>${Number(quote.total).toFixed(2)}</dd></div><p>Membership year ends {new Date(quote.yearEnd+'T00:00:00').toLocaleDateString('en-AU',{day:'numeric',month:'long',year:'numeric'})}. Payment instructions will be included on your invoice.</p></dl> : <p role="status" className="mt-4 text-sm">{quoteError||'Checking your membership fee…'}</p>}
              {scholarshipSettings.available && <div className="mt-4 rounded-2xl border border-emerald-200 bg-emerald-50 p-4">
                <label className="flex items-center gap-3 text-sm font-semibold text-emerald-950"><input type="checkbox" checked={scholarshipEnabled} onChange={e => setScholarshipEnabled(e.target.checked)} /> Add an optional scholarship contribution</label>
                {scholarshipEnabled && <label className="mt-3 block text-xs text-emerald-900">One-off contribution amount<input type="number" min={scholarshipSettings.minimumAmount} step="0.01" value={scholarshipAmount} onChange={e => setScholarshipAmount(Number(e.target.value))} className="mt-1 w-36 rounded-lg border border-emerald-300 bg-white px-3 py-2 text-sm" /><span className="ml-2">Minimum ${scholarshipSettings.minimumAmount.toFixed(2)}</span></label>}
              </div>}
              {!user && <div className="mt-4"><TurnstileWidget onToken={setCaptchaToken} /></div>}
            </div>}
          </div>

          <div className="mt-6 flex items-center justify-between gap-3 border-t border-slate-200 pt-5">
            <button type="button" onClick={() => step === 0 ? navigate(user ? '/membership' : '/') : setStep(step - 1)} className="inline-flex items-center gap-1 rounded-xl px-4 py-2.5 text-sm font-semibold text-slate-600 hover:bg-slate-100"><ChevronLeft className="h-4 w-4" />{step === 0 ? (user ? 'Back to portal' : 'Sign in') : 'Back'}</button>
            {step < finalStep ? <button type="button" onClick={() => validateStep() && setStep(step + 1)} className="inline-flex items-center gap-1 rounded-xl bg-slate-950 px-5 py-2.5 text-sm font-semibold text-white hover:bg-blue-950">Continue<ChevronRight className="h-4 w-4" /></button>
              : <button type="button" disabled={busy || (Boolean(user) && (!quote || !!quoteError))} onClick={() => void submit()} className="inline-flex items-center gap-2 rounded-xl bg-blue-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50">{busy ? (user ? 'Submitting application…' : 'Creating account…') : <><Mail className="h-4 w-4" /> {wantsMembership ? 'Submit application' : 'Create portal account'}</>}</button>}
          </div>
        </section>
      </div>
    </main>
  );
};
