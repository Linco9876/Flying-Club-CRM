import React from 'react';
import { ExternalLink, Loader2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { useMembershipDocuments, type MembershipDocument } from '../../hooks/useMembershipDocuments';
import { supabase } from '../../lib/supabase';

export const OrganisationDocumentLibrary: React.FC = () => {
  const { documents, loading, error, refetch } = useMembershipDocuments();
  const openDocument = async (document: MembershipDocument) => {
    // Open synchronously to avoid popup blocking, then obtain a fresh private link.
    const tab = window.open('about:blank', '_blank');
    if (!tab) {
      toast.error('Allow pop-ups for the portal to open this document.');
      return;
    }
    tab.opener = null;
    try {
      let url = document.documentUrl;
      if (document.storagePath) {
        const { data, error } = await supabase.storage.from('organisation-documents')
          .createSignedUrl(document.storagePath, 3600);
        if (error) throw error;
        url = data.signedUrl;
      }
      if (!url) throw new Error('Document unavailable');
      tab.location.replace(url);
    } catch {
      tab.close();
      toast.error('This document could not be opened. Please try again or contact the club.');
    }
  };

  return <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 dark:border-slate-700 dark:bg-slate-900">
    <h2 className="text-lg font-bold text-slate-950 dark:text-white">Organisation documents</h2>
    <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">The current club documents, available to read at any time.</p>
    {loading ? <p role="status" className="mt-4 flex items-center gap-2 text-sm"><Loader2 className="h-4 w-4 animate-spin" />Loading documents…</p>
      : error ? <div role="alert" className="mt-4 text-sm text-red-700">Documents could not be loaded. <button type="button" onClick={() => void refetch()} className="underline">Try again</button></div>
      : <ul className="mt-4 grid gap-3 sm:grid-cols-2">
        {documents.map(document => <li key={document.id}>
          <button type="button" onClick={() => void openDocument(document)} className="flex min-h-14 w-full items-center justify-between gap-3 rounded-xl border border-slate-200 p-3 text-left hover:border-blue-400 hover:bg-blue-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600 dark:border-slate-700 dark:hover:bg-slate-800">
            <span className="min-w-0"><span className="block break-words text-sm font-semibold text-slate-900 dark:text-white">{document.title}</span><span className="mt-1 block text-xs text-slate-500 dark:text-slate-400">Version {document.version} · Opens in a new tab</span></span>
            <ExternalLink className="h-4 w-4 shrink-0 text-blue-700 dark:text-blue-300" />
          </button>
        </li>)}
        {!documents.length && <li className="text-sm text-slate-500">No organisation documents have been published yet.</li>}
      </ul>}
  </section>;
};
