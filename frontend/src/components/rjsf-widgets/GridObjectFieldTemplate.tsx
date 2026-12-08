import type { ObjectFieldTemplateProps } from '@rjsf/utils';
import { cn } from '@/lib/utils';

export function GridObjectFieldTemplate(props: ObjectFieldTemplateProps) {
  const { properties, fieldPathId } = props;
  const isRoot = fieldPathId?.$id === 'root';

  if (!isRoot) {
    return (
      <div className="space-y-3">
        {properties.map((prop) => (
          <div key={prop.name}>{prop.content}</div>
        ))}
      </div>
    );
  }

  return (
    <div className="@container">
      <div className="grid grid-cols-12 gap-x-4 gap-y-1">
        {properties.map((prop) => {
          const uiSchema = (
            prop.content?.props as
              | { uiSchema?: Record<string, unknown> }
              | undefined
          )?.uiSchema;
          const uiOptions = (uiSchema?.['ui:options'] ?? {}) as {
            colSpan?: number;
          };
          const isHalf = uiOptions.colSpan === 6;

          return (
            <div
              key={prop.name}
              className={cn('col-span-12', isHalf && '@sm:col-span-6')}
            >
              {prop.content}
            </div>
          );
        })}
      </div>
    </div>
  );
}
