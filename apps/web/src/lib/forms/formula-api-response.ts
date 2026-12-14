import { NextResponse } from 'next/server';

export function formulaApiError(error: unknown) {
  const message = error instanceof Error ? error.message : 'Formula operation failed.';
  if (message === 'AUTHENTICATION_REQUIRED') return NextResponse.json({ error: 'Sign in is required.', code: 'UNAUTHENTICATED' }, { status: 401 });
  if (message.startsWith('Unauthorized:')) return NextResponse.json({ error: message, code: 'FORBIDDEN' }, { status: 403 });
  if (message.includes('not found')) return NextResponse.json({ error: message, code: 'NOT_FOUND' }, { status: 404 });
  return NextResponse.json({ error: message, code: 'FORMULA_INVALID' }, { status: 422 });
}
