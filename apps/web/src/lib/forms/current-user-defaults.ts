import type { FormSchemaV1 } from '@field/form-engine';
import type { UserProfile } from '@field/types';

/** Resolves only allowlisted identity markers from the authenticated session. */
export function currentUserDefaultFields(schema: FormSchemaV1, user: UserProfile | null,
  profile?: { department?: string | null; employeeReference?: string | null; phone?: string | null }): Record<string, string> {
  if (!user) return {};
  const markers: Record<string, string> = {
    '{{currentUser.name}}': [user.first_name, user.last_name].filter(Boolean).join(' ').trim(),
    '{{currentUser.email}}': user.email,
    '{{currentUser.department}}': profile?.department ?? '',
    '{{currentUser.employeeReference}}': profile?.employeeReference ?? '',
    '{{currentUser.phone}}': profile?.phone ?? '',
  };
  const fields = [...schema.header.sections.flatMap(section => section.fields),
    ...schema.tabs.flatMap(tab => tab.type === 'form' ? tab.sections.flatMap(section => section.fields) : [])];
  const defaults = Object.fromEntries(fields.flatMap(field =>
    typeof field.defaultValue === 'string' && Object.hasOwn(markers, field.defaultValue)
      ? [[field.key, markers[field.defaultValue]]] : []));
  // Older published requisition versions are immutable and may lack the newer
  // profile markers. Fill their known requestor fields without changing schema.
  if (schema.form.key.startsWith('purchase_requisition_')) {
    const legacy: Record<string, string> = {
      requestor_name: markers['{{currentUser.name}}'],
      department: markers['{{currentUser.department}}'],
      employee_id: markers['{{currentUser.employeeReference}}'],
      phone: markers['{{currentUser.phone}}'],
      email: markers['{{currentUser.email}}'],
    };
    for (const field of fields) if (Object.hasOwn(legacy, field.key) && legacy[field.key]) defaults[field.key] = legacy[field.key];
  }
  return defaults;
}
