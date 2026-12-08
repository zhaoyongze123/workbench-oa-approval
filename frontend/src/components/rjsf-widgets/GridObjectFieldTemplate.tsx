import type { ObjectFieldTemplateProps } from '@rjsf/utils';
import {
  FORM_GRID_CONTAINER_CLASS,
  FORM_GRID_RUNTIME_CLASS,
  getFieldGridSpanClass,
} from '@/lib/form-grid-layout';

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
    <div className={FORM_GRID_CONTAINER_CLASS}>
      <div className={FORM_GRID_RUNTIME_CLASS}>
        {properties.map((prop) => {
          const uiSchema = (
            prop.content?.props as
              | { uiSchema?: Record<string, unknown> }
              | undefined
          )?.uiSchema;
          const uiOptions = (uiSchema?.['ui:options'] ?? {}) as {
            colSpan?: number;
          };

          return (
            <div
              key={prop.name}
              className={getFieldGridSpanClass(uiOptions.colSpan)}
            >
              {prop.content}
            </div>
          );
        })}
      </div>
    </div>
  );
}
