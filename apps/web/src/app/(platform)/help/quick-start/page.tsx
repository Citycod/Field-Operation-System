import Link from 'next/link';

export default function QuickStartPage() {
  return <article className="mx-auto max-w-3xl space-y-5 rounded border border-slate-200 bg-white p-5 text-sm text-slate-800 sm:p-8">
    <h1 className="text-xl font-bold text-blue-900">Quick start guide</h1>
    <p>Choose your company in the sidebar. The tools you can use depend on your role.</p>
    <ol className="list-decimal space-y-3 pl-5">
      <li><Link href="/administration" className="font-semibold text-blue-700 underline">Add staff</Link> and give each person the right role.</li>
      <li><Link href="/formulas" className="font-semibold text-blue-700 underline">Create a formula</Link>. Use an expression or write JavaScript or TypeScript. Enter sample values and test it before publishing.</li>
      <li><Link href="/forms" className="font-semibold text-blue-700 underline">Build a form</Link>, add fields, preview it, then publish a version.</li>
      <li><Link href="/payroll" className="font-semibold text-blue-700 underline">Run a test payroll</Link> only after staff, compensation and rules are ready. Review and approve before finalizing.</li>
      <li><Link href="/submissions" className="font-semibold text-blue-700 underline">Track your submissions</Link> and receipts. Open approvals if your role allows it.</li>
    </ol>
    <p>Use <strong>Help → Replay tour</strong> in the top bar whenever you want a guided walk through.</p>
  </article>;
}
