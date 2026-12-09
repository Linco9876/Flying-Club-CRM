import { formatPhoneNumber } from '../../utils/phoneNumbers';
import { readEmergencyContact } from '../../utils/memberProfileReadFields';
import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { CheckCircle2, Plane, ArrowRight } from "lucide-react";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../context/AuthContext";
import { LoginForm } from "./LoginForm";
import { MfaGate } from "./MfaSecurity";
import { getSupabaseFunctionErrorMessage } from "../../lib/supabaseFunctionErrors";
import {
  welcomeContactFields,
  welcomeIntentions,
  missingWelcomeDetails,
  hasWelcomeLandline,
  hasFlyingIntent,
  toggleWelcomeIntention,
  type WelcomeAnswers,
} from "../../utils/memberWelcome";

const button =
  "min-h-12 rounded-xl bg-blue-700 px-5 py-3 font-semibold text-white hover:bg-blue-800 disabled:opacity-50";
const secondary =
  "min-h-12 rounded-xl border border-slate-300 px-5 py-3 font-semibold text-slate-700 hover:bg-slate-50";
const input =
  "mt-2 min-h-12 w-full rounded-xl border border-slate-300 bg-white px-3 py-3 text-base text-slate-900";
const Frame = ({ children }: { children: React.ReactNode }) => (
  <main className="auth-light-surface min-h-screen bg-slate-50 px-4 py-8 sm:py-14">
    <div className="mx-auto max-w-2xl">
      <div className="mb-6 flex items-center gap-3 text-blue-800">
        <Plane className="h-8 w-8" />
        <span className="font-semibold">Bendigo Flying Club</span>
      </div>
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-8">
        {children}
      </div>
      <p className="mt-5 text-center text-sm text-slate-500">
        Need help?{" "}
        <a className="underline" href="mailto:bfc@bendigoflyingclub.com.au">
          Contact the club
        </a>{" "}
        ·{" "}
        <Link className="underline" to="/privacy">
          Privacy notice
        </Link>
      </p>
    </div>
  </main>
);

export const MemberWelcomePage = () => {
  const { user, isLoading, logout } = useAuth();
  const [mode, setMode] = useState<"welcome" | "choose" | "login" | "setup">(
    () =>
      new URLSearchParams(window.location.search).get("signin") === "1"
        ? "login"
        : "welcome",
  );
  const [email, setEmail] = useState("");
  const [confirmedAccount, setConfirmedAccount] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");
  if (isLoading)
    return (
      <Frame>
        <p role="status">Checking your secure session…</p>
      </Frame>
    );
  if (user)
    return (
      <MfaGate>
        {confirmedAccount === user.id ? (
          <MemberWelcomeSetup key={user.id} />
        ) : (
          <Frame>
            <h1 className="text-2xl font-bold">
              Confirm your existing account
            </h1>
            <p className="mt-3 text-slate-600">
              You are signed in as {user.name}. Is this the email address you
              want to use for your existing club account?
            </p>
            <p className="my-5 rounded-xl bg-blue-50 p-4 font-semibold break-all">
              {user.email}
            </p>
            <button
              className={button}
              onClick={() => setConfirmedAccount(user.id)}
            >
              Yes, continue with this account
            </button>
            <button
              className="mt-3 block min-h-11 text-blue-700 underline"
              onClick={async () => {
                await logout();
                setMode("welcome");
              }}
            >
              This is not my account — sign out
            </button>
            <p className="mt-4 text-sm text-slate-600">
              If your email needs changing, contact the club so we can update
              this account and keep your membership, bookings and records
              together.
            </p>
          </Frame>
        )}
      </MfaGate>
    );
  if (mode === "login")
    return <LoginForm initialEmail={email} existingAccountOnly />;
  const requestLink = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const { data, error } = await supabase.functions.invoke("invite-user", {
        body: {
          action: "request_password_reset",
          email: email.trim().toLowerCase(),
          redirectTo: window.location.origin + "/reset-password?welcome=1",
        },
      });
      if (error)
        throw new Error(
          await getSupabaseFunctionErrorMessage(
            error,
            "Unable to request a setup email. Please try again.",
          ),
        );
      if (!data?.accepted)
        throw new Error("Unable to request a setup email. Please try again.");
      setSent(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Please try again.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Frame>
      <h1 className="text-2xl font-bold text-slate-900">
        Welcome to your club portal
      </h1>
      <p className="mt-3 leading-7 text-slate-600">
        Confirm your existing details, fill in anything missing and tell us what
        you would like to do at the club.
      </p>
      {mode === "welcome" ? (
        <form
          className="mt-6 space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            setEmail(email.trim().toLowerCase());
            setMode("choose");
          }}
        >
          <p className="text-slate-600">
            You already have a portal account. Enter the email address the club
            has for you to continue with that account.
          </p>
          <label className="block font-medium">
            Your existing account email
            <input
              className={input}
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
          </label>
          <button className={button}>Continue with this email</button>
          <p className="text-sm text-slate-600">
            Not sure which email we have, or no longer able to access it?
            Contact the club. Please do not create another account.
          </p>
        </form>
      ) : mode === "choose" ? (
        <div className="mt-7 grid gap-3">
          <p className="break-all rounded-xl bg-slate-50 p-3 font-medium">
            {email}
          </p>
          <button
            className="min-h-11 text-blue-700 underline"
            onClick={() => setMode("welcome")}
          >
            Use a different email
          </button>
          <button className={button} onClick={() => setMode("login")}>
            I already have a password — sign in
          </button>
          <button className={secondary} onClick={() => setMode("setup")}>
            Set up or reset my password
          </button>
          <p className="text-sm leading-6 text-slate-500">
            Use the email address the club already has for you. Your bookings
            and records stay in your existing account. We check your details
            after you verify your identity.
          </p>
        </div>
      ) : sent ? (
        <div className="mt-6 space-y-4">
          <h2 className="text-xl font-semibold">Check your email</h2>
          <p className="leading-7">
            If this email matches a portal account, a secure link will arrive
            shortly. Open it to choose a password, then continue your welcome
            setup.
          </p>
          <p className="text-sm text-slate-600">
            Check spam too. If nothing arrives, contact the club to confirm your
            account email. Repeated requests are limited for security.
          </p>
          <button className={secondary} onClick={() => setMode("login")}>
            Back to sign in
          </button>
        </div>
      ) : (
        <form className="mt-6 space-y-4" onSubmit={requestLink}>
          <label className="block font-medium">
            Your existing account email
            <input
              className={input}
              type="email"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          </label>
          <button disabled={busy} className={button}>
            {busy ? "Requesting…" : "Email my secure setup link"}
          </button>
          <button
            type="button"
            className="ml-3 underline"
            onClick={() => setMode("welcome")}
          >
            Back
          </button>
        </form>
      )}
      {error && (
        <p role="alert" className="mt-4 text-red-700">
          {error}
        </p>
      )}
    </Frame>
  );
};

function MemberWelcomeSetup() {
  const { user, logout, refreshUser } = useAuth();
  const [profile, setProfile] = useState<Record<string, string>>({});
  const [original, setOriginal] = useState<Record<string, string>>({});
  const [answers, setAnswers] = useState<WelcomeAnswers>({
    intentions: [],
    pathway: "",
    experience: "",
    review: "",
    confirmed: false,
    step: 0,
  });
  const [courses, setCourses] = useState<string[]>([]);
  const [licences, setLicences] = useState<any[]>([]);
  const [medicals, setMedicals] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const [saved, setSaved] = useState("");
  const load = async () => {
    setLoading(true);
    setError("");
    try {
      const results = await Promise.all([
        supabase
          .from("users")
          .select(
            "name,email,mobile_phone,home_phone,work_phone,address,emergency_contact_name,emergency_contact_phone,emergency_contact_relationship,emergency_contact_updated_at",
          )
          .eq("id", user!.id)
          .single(),
        supabase
          .from("member_welcome_setup")
          .select("*")
          .eq("user_id", user!.id)
          .maybeSingle(),
        supabase
          .from("student_course_enrolments")
          .select("training_courses(title)")
          .eq("student_id", user!.id)
          .eq("status", "active"),
        supabase
          .from("licences")
          .select("type,issuing_authority,verification_status")
          .eq("student_id", user!.id)
          .eq("is_active", true),
        supabase
          .from("member_medicals")
          .select("medical_type,status,expires_on")
          .eq("user_id", user!.id)
          .neq("status", "superseded"),
        supabase
          .from("students")
          .select(
            "raaus_id,casa_id,emergency_contact_name,emergency_contact_phone,emergency_contact_relationship",
          )
          .eq("id", user!.id)
          .maybeSingle(),
      ]);
      for (const r of results) if (r.error) throw r.error;
      const p = results[0].data as any;
      const state = results[1].data as any;
      const names = (results[2].data || [])
        .map((r: any) => r.training_courses?.title)
        .filter(Boolean);
      const legacy = results[5].data as any;
      const details = {
        ...p,
        mobile_phone: formatPhoneNumber(p?.mobile_phone),
        emergency_contact_name: readEmergencyContact(p, legacy)?.name || "",
        emergency_contact_phone: formatPhoneNumber(readEmergencyContact(p, legacy)?.phone),
        emergency_contact_relationship: readEmergencyContact(p, legacy)?.relationship || "",
      };
      setProfile(details);
      setOriginal(p);
      setCourses(names);
      setLicences(results[3].data || []);
      setMedicals(results[4].data || []);
      setAnswers({
        intentions: names.length ? ["continue"] : [],
        pathway:
          legacy?.raaus_id && legacy?.casa_id
            ? "both"
            : legacy?.raaus_id
              ? "raaus"
              : legacy?.casa_id
                ? "casa"
                : "",
        experience: "",
        review: "",
        confirmed: false,
        step: 0,
        ...state?.answers,
      });
      setSaved(state?.updated_at || "");
      setReady(
        missingWelcomeDetails(details).length === 0 &&
          (!state || Boolean(state.completed_at)),
      );
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "Could not load your details. Please retry.",
      );
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => {
    void load();
  }, [user!.id]);
  const flying = hasFlyingIntent(answers.intentions);
  const steps = flying
    ? ["Your details", "Your plans", "Your flying", "Review & finish"]
    : ["Your details", "Your plans", "Review & finish"];
  const step = Math.min(answers.step, steps.length - 1);
  const final = step === steps.length - 1;
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: "instant" });
  }, [step, ready]);
  const save = async (complete = false, next = step) => {
    setBusy(true);
    setError("");
    try {
      const changed = Object.fromEntries(
        welcomeContactFields
          .filter(([key]) => (profile[key] || "") !== (original[key] || ""))
          .map(([key]) => [key, profile[key] || ""]),
      );
      const updated = { ...answers, step: next };
      const { data, error } = await supabase.rpc("save_my_welcome_setup", {
        p_profile: changed,
        p_answers: updated,
        p_complete: complete,
      });
      if (error) throw error;
      setOriginal({ ...profile });
      setSaved(data.updated_at);
      setAnswers(updated);
      await refreshUser();
      if (complete) {
        setReady(true);
      }
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : String(
              (e as any)?.message ||
                "Your details could not be saved. Please retry.",
            ),
      );
    } finally {
      setBusy(false);
    }
  };
  if (loading)
    return (
      <Frame>
        <p role="status">Finding your existing details and courses…</p>
      </Frame>
    );
  if (!profile.name && error)
    return (
      <Frame>
        <p role="alert">{error}</p>
        <button className={button} onClick={load}>
          Retry
        </button>
      </Frame>
    );
  if (ready)
    return (
      <Frame>
        <CheckCircle2 className="h-12 w-12 text-green-600" />
        <h1 className="mt-4 text-2xl font-bold">You’re already set up</h1>
        <p className="mt-3 leading-7 text-slate-600">
          Your account is ready and your contact details are complete. You can
          use your existing login. Aircraft and training eligibility are checked
          separately when booking.
        </p>
        {hasFlyingIntent(answers.intentions) && (
          <div className="mt-5 rounded-xl bg-blue-50 p-4">
            <p className="font-semibold">Your next steps</p>
            {courses.length > 0 && (
              <Link
                className="mt-2 block min-h-11 py-2 text-blue-800 underline"
                to="/pilot-file"
              >
                Continue your current training
              </Link>
            )}
            <Link
              className="block min-h-11 py-2 text-blue-800 underline"
              to="/settings?tab=account-info&accountTab=info&focus=aviation-credentials#account-aviation-credentials"
            >
              Check or upload aviation documents
            </Link>
            <p className="text-sm">
              Add any missing qualifications or medical information here. Staff
              verification is separate from welcome setup.
            </p>
          </div>
        )}
        <div className="mt-6 grid gap-3">
          <button
            className={button}
            onClick={async () => {
              setBusy(true);
              try {
                await logout();
                window.location.assign("/welcome?signin=1");
              } catch {
                setError("Could not sign out. Please try again.");
                setBusy(false);
              }
            }}
            disabled={busy}
          >
            Continue to login <ArrowRight className="ml-2 inline h-4 w-4" />
          </button>
          <Link className={secondary + " text-center"} to="/">
            Open portal — already signed in
          </Link>
          <button
            className="min-h-11 text-blue-700 underline"
            onClick={() => {
              setReady(false);
              setAnswers((a) => ({ ...a, step: 0, confirmed: false }));
            }}
          >
            Review my details and plans
          </button>
        </div>
        {error && (
          <p role="alert" className="text-red-700">
            {error}
          </p>
        )}
      </Frame>
    );
  const canContinue =
    step === 0
      ? missingWelcomeDetails(profile).length === 0
      : step === 1
        ? answers.intentions.length > 0
        : final
          ? answers.confirmed
          : Boolean(answers.pathway);
  return (
    <Frame>
      <p className="text-sm font-semibold text-blue-700">
        Step {step + 1} of {steps.length}
      </p>
      <div className="mt-3 flex gap-2" aria-hidden>
        {steps.map((s, i) => (
          <div
            key={s}
            className={
              "h-1.5 flex-1 rounded-full " +
              (i <= step ? "bg-blue-700" : "bg-slate-200")
            }
          />
        ))}
      </div>
      <h1 className="mt-5 text-2xl font-bold text-slate-900">{steps[step]}</h1>
      {step === 0 && (
        <div className="mt-5 space-y-5">
          <p className="leading-6 text-slate-600">
            Check the details already on file and fill in the gaps.
          </p>
          <p className="rounded-xl bg-slate-50 p-3 text-sm break-all">
            Account email: <strong>{profile.email}</strong>
            <br />
            Contact the club if this needs changing.
          </p>
          {welcomeContactFields.map(([key, label]) => (
            <label className="block font-medium" key={key}>
              {label}
              <input
                required={key !== "mobile_phone" || !hasWelcomeLandline(profile)}
                className={input}
                autoComplete={
                  key === "name"
                    ? "name"
                    : key === "mobile_phone"
                      ? "mobile tel"
                      : key === "address"
                        ? "street-address"
                        : "off"
                }
                type={key.includes("phone") ? "tel" : "text"}
                maxLength={1000}
                value={profile[key] || ""}
                onBlur={event => {
                  if (!key.includes("phone")) return;
                  const value = formatPhoneNumber(event.currentTarget.value);
                  setProfile(current => ({ ...current, [key]: value }));
                }}
                onChange={(e) =>
                  setProfile((p) => ({ ...p, [key]: e.target.value }))
                }
              />
            </label>
          ))}
        </div>
      )}
      {step === 1 && (
        <div className="mt-5 space-y-3">
          {courses.length > 0 && (
            <div className="rounded-xl bg-blue-50 p-4">
              <p className="font-semibold">Your current training</p>
              {courses.map((c) => (
                <p key={c} className="mt-1">
                  {c}
                </p>
              ))}
              <p className="mt-2 text-sm">
                Your enrolments and training records stay in place.
              </p>
            </div>
          )}
          <p className="text-slate-600">Choose everything that applies.</p>
          {welcomeIntentions.map(([id, label]) => (
            <label
              key={id}
              className={
                "flex min-h-14 cursor-pointer items-center gap-3 rounded-xl border p-4 " +
                (answers.intentions.includes(id)
                  ? "border-blue-600 bg-blue-50"
                  : "border-slate-200")
              }
            >
              <input
                type="checkbox"
                checked={answers.intentions.includes(id)}
                onChange={() =>
                  setAnswers((a) => ({
                    ...a,
                    intentions: toggleWelcomeIntention(a.intentions, id),
                  }))
                }
              />
              {label}
            </label>
          ))}
        </div>
      )}
      {step === 2 && flying && !final && (
        <div className="mt-5 space-y-5">
          <fieldset>
            <legend className="font-semibold">
              Which pathway interests you?
            </legend>
            <p className="mt-1 text-sm text-slate-600">
              Choose the authority for the aircraft or training you intend to
              use. It’s fine to be unsure.
            </p>
            <div className="mt-3 grid grid-cols-2 gap-3">
              {[
                ["raaus", "RAAus"],
                ["casa", "CASA"],
                ["both", "Both"],
                ["unsure", "Not sure yet"],
              ].map(([v, l]) => (
                <label
                  key={v}
                  className="flex items-center gap-2 rounded-xl border p-4"
                >
                  <input
                    type="radio"
                    name="pathway"
                    checked={answers.pathway === v}
                    onChange={() => setAnswers((a) => ({ ...a, pathway: v }))}
                  />
                  {l}
                </label>
              ))}
            </div>
          </fieldset>
          <label className="block font-medium">
            Tell us about your flying experience{" "}
            <span className="font-normal text-slate-500">(optional)</span>
            <textarea
              className={input}
              rows={3}
              maxLength={2000}
              placeholder="For example: new to flying, continuing training here, trained elsewhere, or an existing pilot."
              value={answers.experience}
              onChange={(e) =>
                setAnswers((a) => ({ ...a, experience: e.target.value }))
              }
            />
          </label>
          {answers.intentions.includes("review") && (
            <label className="block font-medium">
              What review, endorsement or further training do you need?
              <textarea
                className={input}
                maxLength={2000}
                value={answers.review}
                onChange={(e) =>
                  setAnswers((a) => ({ ...a, review: e.target.value }))
                }
              />
            </label>
          )}
          <div className="rounded-xl border border-slate-200 p-4">
            <h2 className="font-semibold">Already on file</h2>
            {licences.length ? (
              licences.map((l, i) => (
                <p className="mt-2 text-sm" key={i}>
                  {l.type} · {l.issuing_authority} ·{" "}
                  {l.verification_status || "Awaiting review"}
                </p>
              ))
            ) : (
              <p className="mt-2 text-sm">
                No active licences or certificates on file. You don’t need one
                to start learning.
              </p>
            )}
            {medicals.map((m, i) => (
              <p className="mt-2 text-sm" key={i}>
                {m.medical_type} · {m.status}
                {m.expires_on ? " · expires " + m.expires_on : ""}
              </p>
            ))}
            <p className="mt-3 text-sm leading-6 text-slate-600">
              {answers.pathway === "casa"
                ? "You do not need an RAAus certificate for a CASA-only pathway. "
                : answers.pathway === "raaus"
                  ? "You do not need a CASA licence for an RAAus-only pathway. "
                  : ""}
              You can add or correct documents in your profile after setup.
              Existing verification and booking requirements still apply.
            </p>
          </div>
        </div>
      )}
      {final && (
        <div className="mt-5 space-y-4">
          <dl className="space-y-3">
            {welcomeContactFields.map(([k, l]) => (
              <div key={k}>
                <dt className="text-sm text-slate-500">{l}</dt>
                <dd className="break-words font-medium">{profile[k]}</dd>
              </div>
            ))}
          </dl>
          <div className="rounded-xl bg-slate-50 p-4">
            <p className="font-semibold">Your plans</p>
            <p className="mt-1">
              {welcomeIntentions
                .filter(([id]) => answers.intentions.includes(id))
                .map(([, l]) => l)
                .join(" · ")}
            </p>
            {flying && (
              <p className="mt-2">
                Pathway:{" "}
                {answers.pathway === "unsure"
                  ? "Not sure yet"
                  : answers.pathway.toUpperCase()}
              </p>
            )}
          </div>
          <label className="flex items-start gap-3 rounded-xl border p-4">
            <input
              className="mt-1"
              type="checkbox"
              checked={answers.confirmed}
              onChange={(e) =>
                setAnswers((a) => ({ ...a, confirmed: e.target.checked }))
              }
            />
            <span>
              I have checked these details and confirm they are correct.
            </span>
          </label>
          <p className="text-sm leading-6 text-slate-600">
            This confirms your contact details and plans. It does not change
            your membership, enrol you in a course or verify aviation
            qualifications.
          </p>
        </div>
      )}
      {error && (
        <p role="alert" className="mt-4 text-red-700">
          {error}
        </p>
      )}
      <div className="mt-7 flex flex-wrap justify-between gap-3 border-t pt-5">
        {step > 0 && (
          <button
            disabled={busy}
            className={secondary}
            onClick={() => setAnswers((a) => ({ ...a, step: step - 1 }))}
          >
            Back
          </button>
        )}
        <button
          disabled={busy || !canContinue}
          className={button + " ml-auto"}
          onClick={() => save(final, final ? step : step + 1)}
        >
          {busy
            ? "Saving…"
            : final
              ? "Confirm and finish"
              : "Save and continue"}
        </button>
      </div>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-sm text-slate-500">
        <span role="status">
          {saved
            ? "Last saved " + new Date(saved).toLocaleString("en-AU")
            : "Your progress saves when you continue."}
        </span>
        <button
          disabled={busy}
          className="min-h-11 text-blue-700 underline"
          onClick={async () => {
            await save(false, step);
          }}
        >
          Save for later
        </button>
      </div>
    </Frame>
  );
}
