'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { CheckCircle2, Circle } from 'lucide-react';

type Checklist = { staff: boolean; formula: boolean; form: boolean; payroll: boolean };
const items: { key: keyof Checklist; label: string; href: string }[] = [
  { key: 'staff', label: 'Add staff', href: '/administration' },
  { key: 'formula', label: 'Create a formula', href: '/formulas' },
  { key: 'form', label: 'Build a form', href: '/forms' },
  { key: 'payroll', label: 'Run a test payroll', href: '/payroll' },
];

export function GetStartedCard({ organizationId }: { organizationId: string }) {
  const [checklist, setChecklist] = useState<Checklist | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    let live = true;
    const refresh = async () => {
      try {
        const response = await fetch(`/api/onboarding?organizationId=${encodeURIComponent(organizationId)}`);
        if (!response.ok) throw new Error('Unavailable');
        const body = await response.json();
        if (live) { setChecklist(body.checklist ?? null); setError(false); }
      } catch { if (live) setError(true); }
    };
    void refresh();
    const onVisible = () => { if (document.visibilityState === 'visible') void refresh(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { live = false; document.removeEventListener('visibilitychange', onVisible); };
  }, [organizationId]);
  const done = checklist ? items.filter(item => checklist[item.key]).length : 0;
  return <section data-tour="checklist" aria-label="Get started" className="rounded border border-blue-200 bg-white p-4 dark:border-blue-900 dark:bg-slate-900">
    <div className="flex items-center justify-between"><h2 className="text-sm font-bold text-blue-900 dark:text-blue-200">Get started</h2><span className="text-xs text-slate-500">{checklist ? `${done} of ${items.length}` : 'Loading…'}</span></div>
    <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">Your progress updates from your company’s records.</p>
    {error && <p role="alert" className="mt-2 text-xs text-red-700">Could not load progress. Reload to try again.</p>}
    <ul className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">{items.map(item => <li key={item.key}>
      <Link href={item.href} className="flex items-center gap-2 rounded border border-slate-200 px-3 py-2 text-sm text-slate-800 hover:border-blue-500 hover:bg-blue-50 dark:text-slate-100">
        {checklist?.[item.key] ? <CheckCircle2 className="h-4 w-4 shrink-0 text-blue-700" aria-label="Done" /> : <Circle className="h-4 w-4 shrink-0 text-slate-400" aria-label="Not done" />}{item.label}
      </Link>
    </li>)}</ul>
  </section>;
}
