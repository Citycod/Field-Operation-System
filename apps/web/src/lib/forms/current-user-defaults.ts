import type { FormSchemaV1 } from '@field/form-engine';
import type { UserProfile } from '@field/types';

/** Resolves only allowlisted identity markers from the authenticated session. */
export function currentUserDefaultFields(schema: FormSchemaV1, user: UserProfile | null, membershipId?: string): Record<string, string> {
  if (!user) return {};
  const markers: Record<string, string> = {
    '{{currentUser.name}}': [user.first_name, user.last_name].filter(Boolean).join(' ').trim(),
    '{{currentUser.email}}': user.email,
    '{{currentUser.membershipId}}': membershipId ?? '',
  };
  const fields = [...schema.header.sections.flatMap(section => section.fields),
    ...schema.tabs.flatMap(tab => tab.type === 'form' ? tab.sections.flatMap(section => section.fields) : [])];
  return Object.fromEntries(fields.flatMap(field =>
    typeof field.defaultValue === 'string' && Object.hasOwn(markers, field.defaultValue)
      ? [[field.key, markers[field.defaultValue]]] : []));
}
