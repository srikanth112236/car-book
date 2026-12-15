import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { LocaleCurrencyControls } from '@/shared/components/i18n/LocaleCurrencyControls';

interface AuthLayoutProps {
  title: string;
  subtitle: string;
  children: ReactNode;
  footerLink?: {
    text: string;
    actionText: string;
    to: string;
  };
}

const appName = import.meta.env.VITE_APP_NAME ?? 'VedaSynk';

export function AuthLayout({ title, subtitle, children, footerLink }: AuthLayoutProps) {
  return (
    <div className="relative flex min-h-screen items-center justify-center bg-gradient-to-br from-[#f8f7ef] via-[#eff4f1] to-[#e6ece9] p-3 sm:p-6 lg:p-10 antialiased overflow-hidden">
      {/* Background Soft Glow Orbs */}
      <div aria-hidden="true" className="absolute -top-32 -left-32 h-96 w-96 rounded-full bg-amber-200/40 blur-3xl pointer-events-none" />
      <div aria-hidden="true" className="absolute -bottom-32 -right-32 h-96 w-96 rounded-full bg-teal-200/40 blur-3xl pointer-events-none" />

      {/* Main Container Card */}
      <div className="relative w-full max-w-5xl rounded-[2.5rem] bg-white/90 backdrop-blur-xl border border-white/80 shadow-2xl shadow-slate-900/10 overflow-hidden grid grid-cols-1 lg:grid-cols-12 min-h-[620px]">

        {/* Left Form Section */}
        <div className="lg:col-span-6 flex flex-col justify-between p-6 sm:p-10 lg:p-12 z-10">
          <div>
            {/* Brand Logo Chip */}
            <div className="mb-8 flex items-center justify-between">
              <Link to="/" className="inline-flex items-center gap-2 rounded-full border border-slate-200/80 bg-white/80 px-4 py-1.5 shadow-xs hover:border-slate-300 transition">
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-gradient-to-tr from-teal-700 to-emerald-500 font-extrabold text-white text-[11px]">
                  V
                </span>
                <span className="text-xs font-bold tracking-tight text-slate-800">{appName}</span>
              </Link>
              <LocaleCurrencyControls compact />
            </div>

            {/* Title & Subtitle */}
            <div className="mb-6 space-y-1 text-left">
              <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-900 font-sans">
                {title}
              </h1>
              <p className="text-xs sm:text-sm font-medium text-slate-500">
                {subtitle}
              </p>
            </div>

            {/* Form Slot */}
            <div>{children}</div>
          </div>

          {/* Bottom Footer Links */}
          <div className="mt-8 pt-4 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
            {footerLink ? (
              <p className="text-slate-600 font-medium">
                {footerLink.text}{' '}
                <Link to={footerLink.to} className="font-bold text-slate-900 hover:text-teal-700 underline underline-offset-4">
                  {footerLink.actionText}
                </Link>
              </p>
            ) : (
              <span className="text-slate-400">© {new Date().getFullYear()} {appName}</span>
            )}
            <a href="#privacy" onClick={(e) => e.preventDefault()} className="text-slate-500 hover:text-slate-800 font-medium text-[11px] underline">
              Terms & Conditions
            </a>
          </div>
        </div>

        {/* Right Visual Hero Section */}
        <div className="lg:col-span-6 p-3 lg:p-4 hidden lg:block">
          <div className="relative h-full w-full rounded-[2rem] overflow-hidden shadow-lg bg-slate-900 group">
            {/* Hero Image */}
            <img
              src="/auth_hero_team.jpg"
              alt="Workspace collaboration"
              className="h-full w-full object-cover object-center transition-transform duration-700 group-hover:scale-105"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-slate-950/70 via-slate-900/20 to-slate-900/10" />

            {/* Floating Glass Widget 1: Top Task Review */}
            <div className="absolute top-6 left-6 rounded-2xl bg-amber-400 text-slate-950 px-4 py-2.5 shadow-lg backdrop-blur-md border border-amber-300/50 flex flex-col gap-0.5 animate-fade-in">
              <div className="flex items-center gap-2">
                <span className="h-2 w-2 rounded-full bg-slate-900 animate-pulse" />
                <span className="text-xs font-extrabold tracking-tight">Task Review With Team</span>
              </div>
              <span className="text-[10px] font-bold text-slate-800 pl-4">09:30am - 10:00am</span>
            </div>

            {/* Floating Glass Widget 2: Center Calendar Bar */}
            <div className="absolute bottom-28 left-6 right-6 rounded-2xl bg-white/20 backdrop-blur-md border border-white/30 p-3.5 text-white shadow-xl">
              <div className="grid grid-cols-7 text-center gap-1">
                {[
                  { day: 'Sun', date: '22' },
                  { day: 'Mon', date: '23' },
                  { day: 'Tue', date: '24' },
                  { day: 'Wed', date: '25', active: true },
                  { day: 'Thu', date: '26' },
                  { day: 'Fri', date: '27' },
                  { day: 'Sat', date: '28' },
                ].map((item) => (
                  <div
                    key={item.day}
                    className={`flex flex-col items-center py-1 rounded-xl transition ${
                      item.active ? 'bg-white text-slate-900 font-extrabold shadow-sm' : 'text-white/80'
                    }`}
                  >
                    <span className="text-[9px] uppercase tracking-wider font-semibold">{item.day}</span>
                    <span className="text-xs font-bold">{item.date}</span>
                  </div>
                ))}
              </div>
            </div>

            {/* Floating Glass Widget 3: Bottom Meeting Badge */}
            <div className="absolute bottom-6 left-6 right-6 rounded-2xl bg-white/95 backdrop-blur-md p-3 text-slate-900 shadow-xl flex items-center justify-between border border-white/80">
              <div>
                <div className="flex items-center gap-1.5 text-xs font-extrabold text-slate-900">
                  <span className="h-2 w-2 rounded-full bg-emerald-500" />
                  <span>Daily Meeting</span>
                </div>
                <div className="text-[11px] font-medium text-slate-500 pl-3.5">12:00pm - 01:00pm</div>
              </div>
              {/* Stacked Team Avatars */}
              <div className="flex -space-x-2 overflow-hidden">
                <div className="inline-block h-7 w-7 rounded-full ring-2 ring-white bg-teal-600 text-white font-bold text-[10px] flex items-center justify-center">
                  AL
                </div>
                <div className="inline-block h-7 w-7 rounded-full ring-2 ring-white bg-amber-500 text-white font-bold text-[10px] flex items-center justify-center">
                  JS
                </div>
                <div className="inline-block h-7 w-7 rounded-full ring-2 ring-white bg-slate-800 text-white font-bold text-[10px] flex items-center justify-center">
                  +3
                </div>
              </div>
            </div>
          </div>
        </div>

      </div>
    </div>
  );
}
