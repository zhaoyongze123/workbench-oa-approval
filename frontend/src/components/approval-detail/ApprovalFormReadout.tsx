import { FileAttachmentList } from '@/components/files/FileAttachmentList';
import type { AttachmentMeta } from '@/components/files/file-utils';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';

export interface ApprovalFormReadoutProps {
  formData: Record<string, unknown>;
  formSchema: Record<string, unknown>;
  uiSchema?: Record<string, unknown>;
  fieldPermissions?: Record<string, string>;
  editableKeys?: string[];
  resolveUserName: (id: string) => string;
}

type SchemaNode = Record<string, unknown>;

interface ReadoutField {
  key: string;
  value: unknown;
  schema: SchemaNode;
  ui: SchemaNode;
}

function asRecord(value: unknown): SchemaNode {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as SchemaNode)
    : {};
}

function isAttachment(value: unknown): value is AttachmentMeta {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const file = value as Record<string, unknown>;
  return typeof file.name === 'string' && typeof file.id === 'string';
}

function isAttachmentList(value: unknown): value is AttachmentMeta[] {
  return Array.isArray(value) && value.length > 0 && value.every(isAttachment);
}

function attachmentFiles(value: unknown): AttachmentMeta[] {
  if (isAttachmentList(value)) return value;
  return isAttachment(value) ? [value] : [];
}

function isSubtableValue(value: unknown): value is Record<string, unknown>[] {
  return (
    Array.isArray(value) &&
    value.every((row) => row !== null && typeof row === 'object' && !Array.isArray(row))
  );
}

function isUserSchema(schema: SchemaNode, ui: SchemaNode): boolean {
  const xOa = asRecord(schema['x-oa']);
  const options = asRecord(ui['ui:options']);
  return (
    xOa.controlType === 'user' ||
    ui['ui:widget'] === 'UserPickerWidget' ||
    options.controlType === 'user'
  );
}

function toDisplayText(
  value: unknown,
  schema: SchemaNode,
  ui: SchemaNode,
  resolveUserName: (id: string) => string,
): string {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'boolean') return value ? '是' : '否';

  if (isUserSchema(schema, ui)) {
    const resolve = (user: unknown) => {
      if (typeof user === 'string' || typeof user === 'number') {
        return resolveUserName(String(user));
      }
      if (user && typeof user === 'object') {
        const userRecord = user as Record<string, unknown>;
        const id = userRecord.id ?? userRecord.userId;
        if (id !== undefined) return resolveUserName(String(id));
        if (typeof userRecord.name === 'string') return userRecord.name;
      }
      return String(user);
    };
    return Array.isArray(value) ? value.map(resolve).join('、') || '—' : resolve(value);
  }

  if (Array.isArray(value)) {
    if (value.length === 0) return '—';
    if (value.every((item) => item === null || typeof item !== 'object')) {
      const enumValues = Array.isArray(schema.enum) ? schema.enum : [];
      const enumNames = Array.isArray(schema.enumNames) ? schema.enumNames : [];
      return value
        .map((item) => {
          const index = enumValues.findIndex((option) => option === item);
          return index >= 0 && typeof enumNames[index] === 'string'
            ? enumNames[index]
            : String(item);
        })
        .join('、');
    }
    return `共 ${value.length} 项`;
  }

  if (typeof value === 'object') return '';
  const enumValues = Array.isArray(schema.enum) ? schema.enum : [];
  const enumNames = Array.isArray(schema.enumNames) ? schema.enumNames : [];
  const enumIndex = enumValues.findIndex((option) => option === value);
  if (enumIndex >= 0 && typeof enumNames[enumIndex] === 'string') {
    return enumNames[enumIndex];
  }
  return String(value);
}

function FieldObjectValue({
  value,
  schema,
  ui,
  resolveUserName,
}: {
  value: Record<string, unknown>;
  schema: SchemaNode;
  ui: SchemaNode;
  resolveUserName: (id: string) => string;
}) {
  const entries = Object.entries(value).filter(([, item]) => item !== undefined);
  if (entries.length === 0) return <span>—</span>;
  const properties = asRecord(schema.properties);
  const uiProperties = asRecord(ui);
  return (
    <dl className="@container grid min-w-0 grid-cols-1 gap-x-4 gap-y-2 @lg:grid-cols-2">
      {entries.map(([key, item]) => (
        <div key={key} className="min-w-0">
          <dt className="text-xs text-muted-foreground">
            {typeof asRecord(properties[key]).title === 'string'
              ? String(asRecord(properties[key]).title)
              : key}
          </dt>
          <dd className="mt-0.5 min-w-0 break-words text-sm text-foreground">
            <FieldValue
              value={item}
              schema={asRecord(properties[key])}
              ui={asRecord(uiProperties[key])}
              resolveUserName={resolveUserName}
            />
          </dd>
        </div>
      ))}
    </dl>
  );
}

function SubtableReadout({
  rows,
  schema,
  ui,
  resolveUserName,
}: {
  rows: Record<string, unknown>[];
  schema: SchemaNode;
  ui: SchemaNode;
  resolveUserName: (id: string) => string;
}) {
  const items = asRecord(schema.items);
  const columns = Object.entries(asRecord(items.properties));
  const keys =
    columns.length > 0
      ? columns.map(([key]) => key)
      : [...new Set(rows.flatMap((row) => Object.keys(row)))];

  if (rows.length === 0) {
    return <p className="text-sm text-muted-foreground">暂无明细</p>;
  }

  return (
    <Table className="min-w-max">
      <TableHeader>
        <TableRow>
          <TableHead className="w-10 text-center">#</TableHead>
          {keys.map((key) => (
            <TableHead key={key} className="min-w-[140px] text-xs">
              {typeof asRecord(columns.find(([columnKey]) => columnKey === key)?.[1])
                .title === 'string'
                ? String(
                    asRecord(columns.find(([columnKey]) => columnKey === key)?.[1]).title,
                  )
                : key}
            </TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row, rowIndex) => (
          <TableRow key={rowIndex}>
            <TableCell className="text-center text-xs text-muted-foreground">
              {rowIndex + 1}
            </TableCell>
            {keys.map((key) => {
              const columnSchema = asRecord(asRecord(items.properties)[key]);
              const columnUi = asRecord(asRecord(ui.items)[key]);
              const value = row[key];
              return (
                <TableCell key={key} className="max-w-[280px] align-top text-sm">
                  <FieldValue
                    value={value}
                    schema={columnSchema}
                    ui={columnUi}
                    resolveUserName={resolveUserName}
                  />
                </TableCell>
              );
            })}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

function orderedKeys(
  schemaKeys: string[],
  dataKeys: string[],
  uiOrder: unknown,
): string[] {
  const allKeys = [...new Set([...schemaKeys, ...dataKeys])];
  const explicit = Array.isArray(uiOrder)
    ? uiOrder.filter((key): key is string => typeof key === 'string')
    : [];
  const ordered: string[] = [];
  for (const key of explicit) {
    if (key === '*') {
      for (const candidate of allKeys) {
        if (!explicit.includes(candidate) && !ordered.includes(candidate)) {
          ordered.push(candidate);
        }
      }
    } else if (allKeys.includes(key) && !ordered.includes(key)) {
      ordered.push(key);
    }
  }
  for (const key of allKeys) {
    if (!ordered.includes(key)) ordered.push(key);
  }
  return ordered;
}

function makeFields(props: ApprovalFormReadoutProps): ReadoutField[] {
  const schemaProperties = asRecord(props.formSchema.properties);
  const uiOrder = props.uiSchema?.['ui:order'];
  const keys = orderedKeys(
    Object.keys(schemaProperties),
    Object.keys(props.formData),
    uiOrder,
  );
  const editable = new Set(props.editableKeys ?? []);
  return keys
    .filter(
      (key) =>
        key in props.formData &&
        props.fieldPermissions?.[key] !== 'hidden' &&
        asRecord(props.uiSchema?.[key])['ui:widget'] !== 'hidden' &&
        !editable.has(key),
    )
    .map((key) => ({
      key,
      value: props.formData[key],
      schema: asRecord(schemaProperties[key]),
      ui: asRecord(props.uiSchema?.[key]),
    }));
}

function hasStructuredDefinition(schema: SchemaNode): boolean {
  return (
    Object.keys(asRecord(schema.properties)).length > 0 ||
    Object.keys(asRecord(asRecord(schema.items).properties)).length > 0
  );
}

function isAttachmentField(field: ReadoutField): boolean {
  const xOa = asRecord(field.schema['x-oa']);
  if (isUserSchema(field.schema, field.ui) || xOa.controlType === 'subtable')
    return false;
  if (xOa.controlType === 'attachment' || field.ui['ui:widget'] === 'AttachmentWidget')
    return true;
  // 结构化定义优先于值形状，避免将含 id/name 的人员或业务明细误判为附件。
  return !hasStructuredDefinition(field.schema) && isAttachmentList(field.value);
}

function FieldValue({
  value,
  schema,
  ui,
  resolveUserName,
}: {
  value: unknown;
  schema: SchemaNode;
  ui: SchemaNode;
  resolveUserName: (id: string) => string;
}) {
  const xOa = asRecord(schema['x-oa']);
  if (isUserSchema(schema, ui)) {
    return (
      <span className="whitespace-pre-wrap break-words">
        {toDisplayText(value, schema, ui, resolveUserName)}
      </span>
    );
  }
  const declaredAttachment =
    xOa.controlType === 'attachment' || ui['ui:widget'] === 'AttachmentWidget';
  if (
    declaredAttachment ||
    (xOa.controlType !== 'subtable' &&
      !hasStructuredDefinition(schema) &&
      (isAttachment(value) || isAttachmentList(value)))
  ) {
    return <FileAttachmentList files={attachmentFiles(value)} emptyText="暂无附件" />;
  }
  if (
    (xOa.controlType === 'subtable' || (Array.isArray(value) && value.length > 0)) &&
    isSubtableValue(value)
  ) {
    return (
      <SubtableReadout
        rows={value}
        schema={schema}
        ui={ui}
        resolveUserName={resolveUserName}
      />
    );
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return (
      <FieldObjectValue
        value={value as Record<string, unknown>}
        schema={schema}
        ui={ui}
        resolveUserName={resolveUserName}
      />
    );
  }
  return (
    <span className="whitespace-pre-wrap break-words">
      {toDisplayText(value, schema, ui, resolveUserName)}
    </span>
  );
}

function isSubtableField(field: ReadoutField): boolean {
  const xOa = asRecord(field.schema['x-oa']);
  return (
    xOa.controlType === 'subtable' ||
    (Array.isArray(field.value) && field.value.length > 0 && isSubtableValue(field.value))
  );
}

function fieldIsWide(field: ReadoutField): boolean {
  const xOa = asRecord(field.schema['x-oa']);
  const options = asRecord(field.ui['ui:options']);
  const layout = asRecord(xOa.layout);
  const controlType = xOa.controlType;
  return (
    isAttachmentField(field) ||
    isSubtableField(field) ||
    (field.value !== null &&
      typeof field.value === 'object' &&
      !Array.isArray(field.value)) ||
    controlType === 'textarea' ||
    field.ui['ui:widget'] === 'textarea' ||
    (typeof field.value === 'string' &&
      (field.value.includes('\n') || field.value.length > 120)) ||
    layout.colSpan === 12 ||
    options.layout === 'full' ||
    options.colSpan === 12
  );
}

export function ApprovalFormReadout(props: ApprovalFormReadoutProps) {
  const fields = makeFields(props);
  const attachmentFields = fields.filter(isAttachmentField);
  const informationFields = fields.filter((field) => !isAttachmentField(field));

  return (
    <div className="space-y-6">
      <section aria-labelledby="approval-form-readout-title" className="space-y-3">
        <h3
          id="approval-form-readout-title"
          className="text-sm font-semibold text-foreground"
        >
          申请信息
        </h3>
        {informationFields.length === 0 ? (
          <p className="text-sm text-muted-foreground">暂无申请信息</p>
        ) : (
          <dl className="@container grid grid-cols-2 gap-x-6 gap-y-4">
            {informationFields.map((field) => {
              const label =
                typeof field.schema.title === 'string' ? field.schema.title : field.key;
              const wide = fieldIsWide(field);
              const itemClass = wide
                ? 'col-span-2 min-w-0 space-y-1'
                : 'col-span-2 min-w-0 space-y-1 @lg:col-span-1';
              return (
                <div
                  key={field.key}
                  className={itemClass}
                  data-testid={`detail-field-${field.key}`}
                >
                  <dt className="text-xs text-muted-foreground">{label}</dt>
                  <dd className="min-w-0 break-words text-sm text-foreground">
                    <FieldValue
                      value={field.value}
                      schema={field.schema}
                      ui={field.ui}
                      resolveUserName={props.resolveUserName}
                    />
                  </dd>
                </div>
              );
            })}
          </dl>
        )}
      </section>

      <section
        data-testid="detail-attachments"
        aria-labelledby="approval-related-attachments-title"
        className="space-y-3"
      >
        <h3
          id="approval-related-attachments-title"
          className="text-sm font-semibold text-foreground"
        >
          相关附件
          {attachmentFields.length > 0 && (
            <span className="ml-2 text-xs font-normal text-muted-foreground">
              {attachmentFields.reduce(
                (count, field) =>
                  count + (isAttachmentList(field.value) ? field.value.length : 0),
                0,
              )}{' '}
              个文件
            </span>
          )}
        </h3>
        {attachmentFields.length === 0 ? (
          <p className="text-sm text-muted-foreground">暂无相关附件</p>
        ) : (
          <dl className="space-y-4">
            {attachmentFields.map((field) => (
              <div key={field.key} className="min-w-0 space-y-1.5">
                <dt
                  className={
                    attachmentFields.length === 1 && field.schema.title === '相关附件'
                      ? 'sr-only'
                      : 'text-xs text-muted-foreground'
                  }
                >
                  {typeof field.schema.title === 'string'
                    ? field.schema.title
                    : field.key}
                </dt>
                <dd className="min-w-0">
                  <FileAttachmentList
                    files={attachmentFiles(field.value)}
                    emptyText="暂无附件"
                  />
                </dd>
              </div>
            ))}
          </dl>
        )}
      </section>
    </div>
  );
}
