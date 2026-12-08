import { cn } from './utils';

export type FormFieldColSpan = 12 | 6;

/**
 * Shared responsive form grid contract used by:
 * 1. Form Studio Design Canvas (`FormCanvas`)
 * 2. Form Studio Real Preview (`FormCanvas` preview mode)
 * 3. Runtime Approval Form (`GridObjectFieldTemplate` in `NewApprovalPage`)
 *
 * Uses Tailwind v4 container queries (`@container` + `@lg:col-span-6`, where
 * `@lg` = 32rem / 512px) so column layout always responds to the form
 * container's actual available width rather than the browser viewport.
 */
export const FORM_GRID_CONTAINER_CLASS = '@container';

export const FORM_GRID_CANVAS_CLASS = 'grid grid-cols-12 gap-3';

export const FORM_GRID_RUNTIME_CLASS = 'grid grid-cols-12 gap-x-4 gap-y-2';

export function getFieldGridSpanClass(
  colSpan?: FormFieldColSpan | number,
): string {
  return cn('col-span-12', colSpan === 6 && '@lg:col-span-6');
}
