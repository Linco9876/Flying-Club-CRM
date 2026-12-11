import React, { useState } from 'react';
import { supabase } from '../../lib/supabase';
import { Plane, ArrowLeft } from 'lucide-react';
import toast from 'react-hot-toast';
import { getSupabaseFunctionErrorMessage } from '../../lib/supabaseFunctionErrors';
import { getAuthErrorMessage } from '../../utils/authErrorMessage';

interface ForgotPasswordFormProps {
  onBackToLogin: () => void;
  initialEmail?: string;
  existingAccountOnly?: boolean;
}

export const ForgotPasswordForm: React.FC<ForgotPasswordFormProps> = ({ onBackToLogin, initialEmail = '', existingAccountOnly = false }) => {
  const [email, setEmail] = useState(initialEmail);
  const [isLoading, setIsLoading] = useState(false);
  const [emailSent, setEmailSent] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!email) {
      toast.error('Please enter your email address');
      return;
    }

    setIsLoading(true);

    try {
      const authRedirectOrigin = import.meta.env.VITE_AUTH_REDIRECT_ORIGIN?.trim();
      const redirectOrigin = authRedirectOrigin || window.location.origin;
      const basePath = authRedirectOrigin ? '/' : import.meta.env.BASE_URL;
      const redirectUrl = `${redirectOrigin.replace(/\/$/, '')}${basePath}reset-password${window.location.pathname === '/welcome' ? '?welcome=1' : ''}`;

      const { data, error } = await supabase.functions.invoke<{
        accepted?: boolean;
        message?: string;
      }>('invite-user', {
        body: {
          action: 'request_password_reset',
          email: email.trim().toLowerCase(),
          redirectTo: redirectUrl,
        },
      });

      if (error) {
        throw new Error(await getSupabaseFunctionErrorMessage(
          error,
          'The password reset service could not be reached. Please check your connection and try again.',
        ));
      }
      if (!data?.accepted) {
        throw new Error('The password reset request could not be submitted. Please try again.');
      }

      setEmailSent(true);
      toast.success('Password reset request received. Check your inbox shortly.');
    } catch (error: unknown) {
      console.error('Password reset error:', error);
      toast.error(getAuthErrorMessage(
        error,
        'The reset email could not be requested. Please wait a moment and try again.',
      ));
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="auth-light-surface auth-hero-surface relative flex flex-col overflow-hidden bg-[#f8fbff] lg:grid lg:grid-cols-2">
      <img
        src="/auth-aircraft-sunset.webp"
        alt=""
        className="auth-hero-image absolute inset-0 h-full w-full object-cover object-[12%_center] lg:object-left"
      />
      <div className="auth-hero-shade absolute inset-0 bg-gradient-to-br from-black/45 via-black/15 to-black/35" />
      <div className="auth-login-wash pointer-events-none absolute inset-0 hidden lg:block" />

      <div className="relative hidden lg:flex">
        <div className="relative z-10 flex w-full flex-col items-center justify-center px-12 text-center text-white">
          <div className="mb-6 flex h-14 w-14 items-center justify-center rounded-full bg-white/15 backdrop-blur">
            <Plane className="h-7 w-7" />
          </div>
          <h1 className="text-5xl font-extrabold tracking-tight">Bendigo Flying Club</h1>
          <p className="mt-4 max-w-md text-base font-medium text-white/90">
            Get back into your flight training portal
          </p>
        </div>
      </div>

      <div className="relative flex flex-1 items-center justify-center bg-transparent px-4 py-10 sm:px-6 lg:-ml-px lg:px-10">
        <div className="relative z-20 w-full max-w-lg">
          <div className="auth-mobile-brand mb-8 text-center lg:hidden">
            <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-blue-600">
              <Plane className="h-8 w-8 text-white" />
            </div>
            <h2 className="text-3xl font-extrabold text-white drop-shadow">Bendigo Flying Club</h2>
            <p className="mt-2 text-white/90 drop-shadow">Reset Password</p>
          </div>

        <div className="rounded-2xl border border-gray-200 bg-white p-8 shadow-xl">
          {emailSent ? (
            <div className="text-center space-y-4">
              <div className="mx-auto flex items-center justify-center h-12 w-12 rounded-full bg-green-100">
                <svg className="h-6 w-6 text-green-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                </svg>
              </div>
              <div>
                <h3 className="mb-2 text-lg font-medium text-gray-900">Check your email</h3>
                <p className="text-sm text-gray-600">
                  If <span className="break-all font-medium">{email}</span> matches a portal account, we’ll send a secure password reset link.
                </p>
              </div>
              <div className="space-y-3 rounded-xl bg-slate-50 p-4 text-left text-sm text-gray-600">
                <p>
                  If the link hasn’t arrived after <strong>10 minutes</strong>, check your junk or spam folder and{' '}
                  <button type="button" onClick={() => setEmailSent(false)} className="font-semibold text-blue-600 underline hover:text-blue-500">
                    try another email address
                  </button>{' '}
                  you may have used.
                </p>
                <p>
                  Already a club member?{' '}
                  <a href="mailto:bfc@bendigoflyingclub.com.au" className="font-semibold text-blue-600 underline hover:text-blue-500">
                    Contact the club
                  </a>{' '}
                  to confirm the email address on file before creating a new account.
                </p>
                {!existingAccountOnly && (
                  <p>
                    New to the club and never had a portal account?{' '}
                    <a href="/join" className="font-semibold text-blue-600 underline hover:text-blue-500">
                      Create an account
                    </a>.
                  </p>
                )}
              </div>
              <button
                onClick={onBackToLogin}
                className="flex w-full items-center justify-center rounded-xl border border-gray-300 bg-white px-4 py-3 text-sm font-semibold text-gray-700 shadow-sm transition-colors hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2"
              >
                <ArrowLeft className="h-4 w-4 mr-2" />
                Back to Sign In
              </button>
            </div>
          ) : (
            <form className="space-y-6" onSubmit={handleSubmit}>
              <div className="mb-8 text-center">
                <h2 className="text-3xl font-extrabold text-slate-950">Reset password</h2>
                <p className="mt-2 text-sm text-gray-500">Enter your email to receive a reset link</p>
              </div>

              <div>
                <label htmlFor="email" className="block text-sm font-medium text-gray-700 mb-2">
                  Email Address
                </label>
                <input
                  id="email"
                  name="email"
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full rounded-md border border-gray-300 px-3 py-3 shadow-sm placeholder-gray-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  placeholder="Enter your email address"
                />
              </div>

              <button
                type="submit"
                disabled={isLoading}
                className="flex w-full justify-center rounded-xl border border-transparent bg-slate-950 px-4 py-3 text-sm font-semibold text-white shadow-lg shadow-slate-950/20 transition-colors hover:bg-blue-900 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {isLoading ? 'Sending...' : 'Send Reset Link'}
              </button>

              <div className="text-center">
                <button
                  type="button"
                  onClick={onBackToLogin}
                  className="text-sm text-blue-600 hover:text-blue-500 font-medium inline-flex items-center"
                >
                  <ArrowLeft className="h-4 w-4 mr-1" />
                  Back to Sign In
                </button>
              </div>
            </form>
          )}
        </div>
        </div>
      </div>
    </div>
  );
};
