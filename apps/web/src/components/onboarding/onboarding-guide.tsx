'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { driver, type Driver, type DriveStep } from 'driver.js';
import 'driver.js/dist/driver.css';
import { HelpCircle } from 'lucide-react';
import type { PlatformRole } from '@field/types';
import { hasPermission } from '@/lib/permissions/permissions';
import { shouldShowWelcome, type OnboardingProgress } from './onboarding-state';

type TourKey = 'welcome' | 'platform' | 'formulas' | 'forms' | 'builder' | 'code-editor';
type Progress = OnboardingProgress;
type Props = { organizationId: string; role: PlatformRole | null; disabled?: boolean };

function availableSteps(key: Exclude<TourKey, 'welcome'>, role: PlatformRole | null): DriveStep[] {
  const step = (element: string, title: string, description: string): DriveStep => ({ element, popover: { title, description, side: element.includes('checklist') ? 'bottom' : 'right' } });
  if (key === 'formulas') return [
    step('[data-tour="formula-new"]', 'Create a formula', 'Start a new formula here.'),
    step('[data-tour="formula-editor"]', 'Build a calculation', 'Use an expression, or choose JavaScript or TypeScript.'),
    step('[data-tour="formula-code-button"]', 'Write code', 'Open the wide editor to test and save your code.'),
  ];
  if (key === 'forms') return [
    step('[data-tour="forms-create"]', 'Create a form', 'Start with a form, then add fields and calculations.'),
    step('[data-tour="forms-list"]', 'Your forms', 'Open a draft to edit it or a published form to use it.'),
  ];
  if (key === 'builder') return [
    step('[data-tour="builder-workspace"]', 'Form Builder', 'Add fields in Design. Use the other tabs for settings, rules, workflow, and versions.'),
    step('[data-tour="forms"]', 'Form Library', 'Return here to find your forms.'),
  ];
  if (key === 'code-editor') return [
    step('[data-tour="code-editor"]', 'Code editor', 'Write a calculation using the input names shown on the right.'),
    step('[data-tour="easy-mode"]', 'Easy mode', 'Start here for plain names and exact decimal arithmetic.'),
    step('[data-tour="code-test"]', 'Test before publishing', 'Enter samples and check the result without creating a submission.'),
  ];
  const isAdmin = role === 'super_admin' || role === 'business_admin';
  const canPayroll = hasPermission(role, 'payroll.manage');
  if (isAdmin) return [
    step('[data-tour="company"]', 'Your company', 'Switch between companies you can access.'),
    step('[data-tour="staff"]', 'Add staff', 'Invite people and assign their roles.'),
    step('[data-tour="payroll"]', 'Payroll', 'Set up staff pay and run a test period.'),
    step('[data-tour="formulas"]', 'Formula Library', 'Create and test reusable calculations.'),
    step('[data-tour="forms"]', 'Form Builder', 'Create forms and publish a version.'),
    step('[data-tour="approvals"]', 'Approvals', 'Review work waiting for a decision.'),
    step('[data-tour="checklist"]', 'Get started', 'This checklist updates as you complete real setup work.'),
  ];
  if (canPayroll) return [
    step('[data-tour="company"]', 'Your company', 'Check the active company.'),
    step('[data-tour="payroll"]', 'Payroll', 'Prepare and review a payroll period.'),
    step('[data-tour="approvals"]', 'Approvals', 'Review the decisions assigned to you.'),
    step('[data-tour="forms"]', 'Forms', 'Find forms used by your team.'),
  ];
  return [
    step('[data-tour="forms"]', 'My forms', 'Find forms you can fill in.'),
    step('[data-tour="submissions"]', 'My submissions', 'Track forms and receipts you submitted.'),
    step('[data-tour="payroll"]', 'My payslips', 'Open documents you are allowed to view.'),
    step('[data-tour="help"]', 'Help', 'Replay this tour whenever you need it.'),
  ];
}

export function OnboardingGuide({ organizationId, role, disabled = false }: Props) {
  const pathname = usePathname();
  const [progress, setProgress] = useState<Progress | null>(null);
  const [welcomeOpen, setWelcomeOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [error, setError] = useState('');
  const modalRef = useRef<HTMLDivElement>(null);
  const startRef = useRef<HTMLButtonElement>(null);
  const guideRef = useRef<Driver | null>(null);
  const activeTour = useRef<TourKey | null>(null);
  const promptShown = useRef(false);
  const skipOnPath = useRef<string | null>(null);
  const openerRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!organizationId || disabled) return;
    let live = true;
    setProgress(null); setWelcomeOpen(false); promptShown.current = false;
    fetch(`/api/onboarding?organizationId=${encodeURIComponent(organizationId)}`)
      .then(async response => { if (!response.ok) throw new Error('Onboarding could not be loaded.'); return response.json(); })
      .then(body => { if (live) setProgress(body.progress ?? {}); })
      .catch(() => { if (live) setError('Help tours are temporarily unavailable.'); });
    return () => { live = false; guideRef.current?.destroy(); guideRef.current = null; };
  }, [organizationId, disabled]);

  const save = useCallback(async (tourKey: TourKey, state: 'completed' | 'skipped') => {
    const response = await fetch('/api/onboarding', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ organizationId, tourKey, state }) });
    if (!response.ok) { setError('Could not save tour progress. Please try again.'); return false; }
    setProgress(previous => ({ ...previous, [tourKey]: state }));
    return true;
  }, [organizationId]);

  const startTour = useCallback((key: Exclude<TourKey, 'welcome'>) => {
    setHelpOpen(false);
    guideRef.current?.destroy();
    const mobile = window.matchMedia('(max-width: 1023px)').matches;
    const candidates = mobile && key === 'platform' ? [
      { element: '[data-tour="mobile-menu"]', popover: { title: 'Open the menu', description: 'Find your forms, payroll and company tools here.' } },
      { element: '[data-tour="checklist"]', popover: { title: 'Get started', description: 'Track the setup work you can do.' } },
      { element: '[data-tour="help"]', popover: { title: 'Help', description: 'Replay the tour any time.' } },
    ] : availableSteps(key, role);
    const steps = candidates.filter(item => {
      if (!item.element) return true;
      const element = document.querySelector(item.element as string);
      if (!element || element.getClientRects().length === 0 || getComputedStyle(element).visibility === 'hidden') return false;
      if (key === 'formulas' && (item.element === '[data-tour="formula-editor"]' || item.element === '[data-tour="formula-code-button"]') &&
        !document.querySelector('[data-tour="formula-editor"][data-formula-selected="true"]')) return false;
      return true;
    });
    if (!steps.length) return;
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    activeTour.current = key;
    const instance = driver({ steps, showProgress: true, progressText: '{{current}} of {{total}}',
      nextBtnText: 'Next', prevBtnText: 'Back', doneBtnText: 'Done', closeBtnLabel: 'Skip tour',
      allowKeyboardControl: true, animate: !reduceMotion, smoothScroll: !reduceMotion,
      popoverClass: 'fieldops-tour',
      onNextClick: () => instance.moveNext(),
      onDoneClick: () => { void save(key, 'completed'); instance.destroy(); },
      onCloseClick: () => { void save(key, 'skipped'); instance.destroy(); },
      onDestroyed: () => { if (guideRef.current === instance) guideRef.current = null; activeTour.current = null; },
    });
    guideRef.current = instance;
    instance.drive();
  }, [role, save]);

  useEffect(() => {
    if (!progress || disabled || promptShown.current || pathname === '/business/onboarding') return;
    promptShown.current = true;
    if (shouldShowWelcome(progress)) setWelcomeOpen(true);
  }, [progress, disabled, pathname]);

  useEffect(() => {
    if (!progress || welcomeOpen || !progress.welcome || disabled || guideRef.current || skipOnPath.current === pathname) return;
    const key: TourKey | null = pathname === '/formulas' ? 'formulas' : pathname === '/forms' ? 'forms' : /^\/forms\/[^/]+\/builder$/.test(pathname) ? 'builder' : null;
    if (!key || progress[key]) return;
    const timer = window.setTimeout(() => startTour(key), 400);
    return () => window.clearTimeout(timer);
  }, [progress, welcomeOpen, disabled, pathname, startTour]);

  useEffect(() => {
    if (!progress || progress['code-editor'] || welcomeOpen || disabled) return;
    const observer = new MutationObserver(() => {
      if (activeTour.current || !document.querySelector('[data-tour="code-editor"]')) return;
      observer.disconnect();
      window.setTimeout(() => startTour('code-editor'), 150);
    });
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [progress, welcomeOpen, disabled, startTour]);

  useEffect(() => {
    if (!welcomeOpen && !shortcutsOpen) return;
    openerRef.current = document.activeElement as HTMLElement;
    const timer = window.setTimeout(() => startRef.current?.focus(), 0);
    const trap = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); if (welcomeOpen) void save('welcome', 'skipped').then(ok => { if (ok) setWelcomeOpen(false); }); else setShortcutsOpen(false); return; }
      if (event.key !== 'Tab') return;
      const controls = Array.from(modalRef.current?.querySelectorAll<HTMLElement>('button, a[href]') ?? []).filter(item => !item.hasAttribute('disabled'));
      if (!controls.length) return;
      const first = controls[0], last = controls[controls.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', trap);
    return () => { window.clearTimeout(timer); document.removeEventListener('keydown', trap); openerRef.current?.focus(); };
  }, [welcomeOpen, shortcutsOpen, save]);

  const dismiss = async (begin: boolean) => {
    if (!(await save('welcome', begin ? 'completed' : 'skipped'))) return;
    if (!begin) skipOnPath.current = pathname;
    setWelcomeOpen(false);
    if (begin) window.setTimeout(() => startTour('platform'), 100);
  };

  return <>
    <div className="relative" data-tour="help">
      <button type="button" aria-label="Help" aria-expanded={helpOpen} onClick={() => setHelpOpen(value => !value)}
        className="flex h-9 items-center gap-1 rounded-md border border-blue-200 px-2 text-xs font-semibold text-blue-800 hover:bg-blue-50">
        <HelpCircle className="h-4 w-4" /><span className="hidden sm:inline">Help</span>
      </button>
      {helpOpen && <div className="absolute right-0 top-10 z-40 w-48 rounded border border-slate-200 bg-white p-1 shadow-lg" role="menu">
        <button role="menuitem" className="block w-full rounded px-3 py-2 text-left text-sm hover:bg-blue-50" onClick={() => startTour('platform')}>Replay tour</button>
        <Link role="menuitem" className="block rounded px-3 py-2 text-sm hover:bg-blue-50" href="/help/quick-start" onClick={() => setHelpOpen(false)}>Quick start guide</Link>
        <button role="menuitem" className="block w-full rounded px-3 py-2 text-left text-sm hover:bg-blue-50" onClick={() => { setHelpOpen(false); setShortcutsOpen(true); }}>Shortcuts</button>
      </div>}
    </div>
    {error && <span role="alert" className="sr-only">{error}</span>}
    {(welcomeOpen || shortcutsOpen) && <div className="fixed inset-0 z-[120] flex items-center justify-center bg-slate-950/65 p-4">
      <div ref={modalRef} role="dialog" aria-modal="true" aria-labelledby="onboarding-title" className="w-full max-w-md rounded-lg border border-blue-200 bg-white p-5 shadow-2xl sm:p-6">
        {welcomeOpen ? <>
          <h2 id="onboarding-title" className="text-xl font-bold text-blue-900">Welcome to FieldOps</h2>
          <div className="mt-3 space-y-1 text-sm text-slate-700"><p>Build and fill forms for your daily work.</p><p>Manage people, approvals, and payroll in one place.</p><p>Use the tour to find the tools you need.</p></div>
          <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <button type="button" className="rounded border border-slate-300 px-4 py-2 text-sm" onClick={() => void dismiss(false)}>Skip for now</button>
            <button ref={startRef} type="button" className="rounded bg-blue-700 px-4 py-2 text-sm font-semibold text-white" onClick={() => void dismiss(true)}>Start tour</button>
          </div>
        </> : <>
          <h2 id="onboarding-title" className="text-xl font-bold text-blue-900">Shortcuts</h2>
          <ul className="mt-3 space-y-2 text-sm text-slate-700"><li><kbd>Tab</kbd> moves through controls.</li><li><kbd>Enter</kbd> activates a control.</li><li><kbd>Esc</kbd> closes a panel or skips a tour.</li><li><kbd>Ctrl+Enter</kbd> tests a code formula.</li><li><kbd>Ctrl+S</kbd> saves a code draft.</li></ul>
          <button ref={startRef} type="button" className="mt-6 rounded bg-blue-700 px-4 py-2 text-sm font-semibold text-white" onClick={() => setShortcutsOpen(false)}>Close</button>
        </>}
      </div>
    </div>}
  </>;
}
