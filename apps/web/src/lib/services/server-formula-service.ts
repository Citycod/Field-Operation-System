import 'server-only';
import type { Database } from '@field/types';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { SupabaseFormulaRepository } from '@/lib/repositories/supabase/supabase-formula-repository';
import { SupabaseMembershipRepository } from '@/lib/repositories/supabase/supabase-membership-repository';
import { FormulaLibraryService } from './formula-library-service';

export async function authenticatedFormulaService() {
  const client = await createClient();
  const { data: { user }, error } = await client.auth.getUser();
  if (error || !user) throw new Error('AUTHENTICATION_REQUIRED');
  const repositoryClient = client as unknown as SupabaseClient<Database>;
  return {
    userId: user.id,
    service: new FormulaLibraryService(
      new SupabaseFormulaRepository(createAdminClient()),
      new SupabaseMembershipRepository(repositoryClient),
    ),
  };
}
