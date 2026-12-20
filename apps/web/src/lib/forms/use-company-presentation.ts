'use client';
import { useEffect, useState } from 'react';

export function useCompanyPresentation(organizationId: string | null | undefined, name: string | undefined) {
  const [profile, setProfile] = useState<{ logoUrl?: string; currencyCode?: string }>({});
  useEffect(() => {
    if (!organizationId) { setProfile({}); return; }
    let live = true;
    fetch(`/api/organizations/${encodeURIComponent(organizationId)}`).then(response => response.ok ? response.json() : null).then(body => {
      if (!live) return;
      const path = body?.profile?.logo_path;
      setProfile({ logoUrl: typeof path === 'string' && /^(https:\/\/|\/)/.test(path) ? path : undefined,
        currencyCode: body?.profile?.currency_code ?? 'NGN' });
    }).catch(() => { if (live) setProfile({}); });
    return () => { live = false; };
  }, [organizationId]);
  return { name: name ?? 'Company', ...profile };
}
