import { Form, Input, InputNumber, Modal, Select } from "antd";
import { useEffect } from "react";

export interface RecordField {
  name: string;
  label: string;
  type?: "text" | "number" | "textarea" | "select" | "date";
  options?: { label: string; value: string }[];
  required?: boolean;
  min?: number;
  max?: number;
  step?: number;
  placeholder?: string;
}

interface RecordFormModalProps {
  open: boolean;
  title: string;
  fields: RecordField[];
  initialValues?: Record<string, unknown>;
  confirmLoading?: boolean;
  onCancel: () => void;
  onSubmit: (values: Record<string, unknown>) => Promise<void> | void;
}

export function RecordFormModal({
  open,
  title,
  fields,
  initialValues,
  confirmLoading,
  onCancel,
  onSubmit,
}: RecordFormModalProps) {
  const [form] = Form.useForm();

  useEffect(() => {
    if (!open) return;
    form.resetFields();
    form.setFieldsValue(initialValues || {});
  }, [form, initialValues, open]);

  const handleSubmit = async () => {
    const values = await form.validateFields();
    await onSubmit(values as Record<string, unknown>);
  };

  return (
    <Modal
      open={open}
      title={title}
      onCancel={onCancel}
      onOk={handleSubmit}
      confirmLoading={confirmLoading}
      destroyOnClose
      width={640}
      okText="保存"
      cancelText="取消"
    >
      <Form form={form} layout="vertical" className="ops-record-form">
        {fields.map((field) => (
          <Form.Item
            key={field.name}
            name={field.name}
            label={field.label}
            rules={
              field.required
                ? [{ required: true, message: `请填写${field.label}` }]
                : undefined
            }
          >
            {field.type === "textarea" ? (
              <Input.TextArea rows={4} placeholder={field.placeholder} />
            ) : field.type === "number" ? (
              <InputNumber
                min={field.min}
                max={field.max}
                step={field.step || 1}
                style={{ width: "100%" }}
                placeholder={field.placeholder}
              />
            ) : field.type === "select" ? (
              <Select
                options={field.options}
                placeholder={field.placeholder || "请选择"}
                allowClear
              />
            ) : (
              <Input
                type={field.type === "date" ? "date" : "text"}
                placeholder={field.placeholder}
              />
            )}
          </Form.Item>
        ))}
      </Form>
    </Modal>
  );
}
