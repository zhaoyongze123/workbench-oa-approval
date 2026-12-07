import Form from '@rjsf/shadcn';
import type { RJSFSchema } from '@rjsf/utils';
import validator from '@rjsf/validator-ajv8';

const schema: RJSFSchema = {
  title: '费用报销单',
  type: 'object',
  required: ['title', 'amount', 'category'],
  properties: {
    title: { type: 'string', title: '报销事由' },
    amount: { type: 'number', title: '报销金额（元）', minimum: 0 },
    category: {
      type: 'string',
      title: '费用类型',
      enum: ['差旅费', '办公用品', '招待费'],
    },
  },
};

export function App() {
  return (
    <div className="mx-auto max-w-xl p-6">
      <Form
        schema={schema}
        validator={validator}
        onSubmit={({ formData }) => console.log(formData)}
      />
    </div>
  );
}
