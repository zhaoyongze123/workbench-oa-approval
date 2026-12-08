import type { RegistryFieldsType, RegistryWidgetsType, TemplatesType } from '@rjsf/utils';
import { RjsfDateWidget } from '@/components/RjsfDateWidget';
import { AttachmentWidget } from './AttachmentWidget';
import { CurrencyWidget } from './CurrencyWidget';
import { DateRangeWidget } from './DateRangeWidget';
import { DeptPickerWidget } from './DeptPickerWidget';
import { DividerField, NoteField } from './DisplayFields';
import { GridObjectFieldTemplate } from './GridObjectFieldTemplate';
import { SubTableArrayTemplate } from './SubTableArrayTemplate';
import { UserPickerWidget } from './UserPickerWidget';

export const OA_RJSF_WIDGETS: RegistryWidgetsType = {
  DateWidget: RjsfDateWidget,
  date: RjsfDateWidget,
  DateRangeWidget,
  CurrencyWidget,
  UserPickerWidget,
  DeptPickerWidget,
  AttachmentWidget,
};

export const OA_RJSF_FIELDS: RegistryFieldsType = {
  DividerField,
  NoteField,
};

export const OA_RJSF_TEMPLATES: Partial<TemplatesType> = {
  ArrayFieldTemplate: SubTableArrayTemplate,
  ObjectFieldTemplate: GridObjectFieldTemplate,
};
