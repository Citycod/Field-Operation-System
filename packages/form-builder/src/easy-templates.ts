export type EasyTemplate = {
  key: string; group: string; title: string; explanation: string;
  source: string; samples: Record<string, string>; expected: string;
};

// These figures are teaching examples only. They are never statutory rules.
export const easyTemplates: EasyTemplate[] = [
  { key: 'gross', group: 'Payroll', title: 'Gross salary', explanation: 'Add basic pay and allowances.',
    source: '// TEST example: use your company amounts.\nreturn basic + housing + transport;',
    samples: { basic: '100000', housing: '20000', transport: '5000' }, expected: '125000.00' },
  { key: 'net', group: 'Payroll', title: 'Net salary', explanation: 'Subtract verified deductions from gross.',
    source: 'return gross - tax - pension - other_deductions;',
    samples: { gross: '125000', tax: '5000', pension: '8000', other_deductions: '2000' }, expected: '110000.00' },
  { key: 'paye', group: 'Payroll', title: 'PAYE by bands', explanation: 'Progressive TEST bands. Replace with approved rates and effective dates before real payroll.',
    source: '// TEST bands only. Edit the table beside the editor.\nreturn bands(income, [{ upTo: 1000, rate: 0 }, { upTo: null, rate: 10 }]);',
    samples: { income: '1500' }, expected: '50.00' },
  { key: 'score', group: 'People', title: 'Bonus by score', explanation: 'Reward a score at or above the chosen threshold.',
    source: 'if (score >= target) { return percent(basic, bonus_rate); }\nreturn 0;',
    samples: { score: '85', target: '80', basic: '100000', bonus_rate: '5' }, expected: '5000.00' },
  { key: 'overtime', group: 'People', title: 'Overtime', explanation: 'Multiply hours by the approved hourly amount and multiplier.',
    source: 'return hours * hourly_amount * multiplier;',
    samples: { hours: '4', hourly_amount: '1000', multiplier: '1.5' }, expected: '6000.00' },
  { key: 'loan', group: 'People', title: 'Loan deduction', explanation: 'Take the smaller of scheduled deduction and outstanding balance.',
    source: 'return min(scheduled, balance);',
    samples: { scheduled: '15000', balance: '12000' }, expected: '12000.00' },
  { key: 'vat', group: 'Sales', title: 'VAT', explanation: 'Apply a supplied rate; no rate is chosen for you.',
    source: 'return percent(amount, vat_rate);',
    samples: { amount: '10000', vat_rate: '7.5' }, expected: '750.00' },
  { key: 'discount', group: 'Sales', title: 'Discount', explanation: 'Reduce a price by a supplied percentage.',
    source: 'return amount - percent(amount, discount_rate);',
    samples: { amount: '10000', discount_rate: '10' }, expected: '9000.00' },
  { key: 'investment', group: 'Finance', title: 'Investment return', explanation: 'Illustrative simple return using supplied principal and rate.',
    source: 'return principal + percent(principal, return_rate);',
    samples: { principal: '10000', return_rate: '5' }, expected: '10500.00' },
];
