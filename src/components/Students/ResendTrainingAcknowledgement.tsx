import React, { useEffect, useRef, useState } from 'react';
import { Mail } from 'lucide-react';
import toast from 'react-hot-toast';
import { supabase } from '../../lib/supabase';
import { getSupabaseFunctionErrorMessage } from '../../lib/supabaseFunctionErrors';

export function ResendTrainingAcknowledgement({ recordId }: { recordId: string }) {
  const [sending, setSending] = useState(false);
  const [retryAt, setRetryAt] = useState<number>(0);
  const inFlight = useRef(false);
  const coolingDown = retryAt > Date.now();
  useEffect(() => {
    if (!retryAt) return;
    const timer = window.setTimeout(() => setRetryAt(0), Math.max(0, retryAt - Date.now()));
    return () => window.clearTimeout(timer);
  }, [retryAt]);
  const resend = async () => {
    if (inFlight.current || coolingDown) return;
    inFlight.current = true;
    setSending(true);
    try {
      const { data, error } = await supabase.functions.invoke('send-training-record-acknowledgement', {
        body: { trainingRecordId: recordId, resend: true },
      });
      if (error) {
        const body = await error.context?.clone?.().json().catch(() => null);
        if (body?.retryAt) setRetryAt(new Date(body.retryAt).getTime());
        throw new Error(await getSupabaseFunctionErrorMessage(error, 'Could not resend the acknowledgement email.'));
      }
      if (data?.skipped) {
        toast(data.reason || 'This record no longer needs acknowledgement.');
        return;
      }
      if (!data?.emailSent) throw new Error('The acknowledgement email was not sent. Please try again later.');
      setRetryAt(new Date(data.retryAt).getTime());
      toast.success('Acknowledgement email resent. You can resend it again in one hour.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not resend the acknowledgement email.');
    } finally {
      inFlight.current = false;
      setSending(false);
    }
  };
  return <button type="button" role="menuitem" disabled={sending || coolingDown} onClick={() => void resend()}
    title={coolingDown ? `Available again at ${new Date(retryAt).toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' })}` : 'Send the student another acknowledgement email. Limited to once per hour per record.'}
    className="flex min-h-11 w-full items-center gap-2 px-3 py-2 text-left text-sm text-gray-700 hover:bg-gray-50 disabled:opacity-50">
    <Mail className="h-4 w-4 shrink-0" />
    <span>{sending ? 'Sending…' : coolingDown ? `Resend after ${new Date(retryAt).toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' })}` : 'Resend acknowledgement email'}</span>
  </button>;
}
