import { DeleteOutlined, EditOutlined, PlusOutlined } from "@ant-design/icons";
import { Form, Input, Modal, Select, Switch, message } from "antd";
import { useEffect, useMemo, useState } from "react";
import { api, ApiError } from "../api";
import type { BundleRule, BundleRulePayload, Template } from "../types";

export function MobileBundleRulesPage() {
  const [rules, setRules] = useState<BundleRule[]>([]);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<BundleRule | null>(null);
  const [saving, setSaving] = useState(false);
  const [form] = Form.useForm<BundleRulePayload>();

  const load = async () => {
    setLoading(true);
    try {
      const [ruleResult, templateResult] = await Promise.all([
        api.bundleRules(),
        api.templates({ status: "active" }),
      ]);
      setRules(ruleResult.items);
      setTemplates(templateResult.items);
    } catch (caught) {
      message.error(caught instanceof ApiError ? caught.message : "合同包规则加载失败");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const triggerOptions = useMemo(
    () =>
      templates
        .filter((item) => item.category !== "通用类")
        .map((item) => ({ label: item.name, value: item.id })),
    [templates],
  );
  const requiredOptions = useMemo(
    () =>
      templates
        .filter((item) => item.category === "通用类")
        .map((item) => ({ label: item.name, value: item.id })),
    [templates],
  );

  const openCreate = () => {
    setEditing(null);
    form.resetFields();
    form.setFieldsValue({ enabled: true, name: "" });
    setOpen(true);
  };

  const openEdit = (rule: BundleRule) => {
    setEditing(rule);
    form.setFieldsValue({
      name: rule.name,
      trigger_template_id: rule.trigger_template_id,
      required_template_id: rule.required_template_id,
      enabled: rule.enabled,
    });
    setOpen(true);
  };

  const submit = async () => {
    try {
      const values = await form.validateFields();
      setSaving(true);
      if (editing) {
        await api.updateBundleRule(editing.id, values);
        message.success("合同包规则已更新");
      } else {
        await api.createBundleRule(values);
        message.success("合同包规则已新增");
      }
      setOpen(false);
      setEditing(null);
      await load();
    } catch (caught) {
      if (caught instanceof ApiError) message.error(caught.message);
    } finally {
      setSaving(false);
    }
  };

  const remove = (rule: BundleRule) => {
    Modal.confirm({
      title: "删除合同包规则？",
      content: `删除后，新建「${rule.trigger_template_name}」时将不再强制配套合同。`,
      okText: "删除",
      okButtonProps: { danger: true },
      cancelText: "取消",
      width: 320,
      onOk: async () => {
        try {
          await api.deleteBundleRule(rule.id);
          message.success("规则已删除");
          await load();
        } catch (caught) {
          message.error(caught instanceof ApiError ? caught.message : "删除失败");
        }
      },
    });
  };

  return (
    <div className="mobile-page-body">
      <div className="mobile-bundle-toolbar">
        <div>
          <span>CONTRACT BUNDLES</span>
          <strong>{loading ? "加载中…" : `${rules.length} 条规则`}</strong>
        </div>
        <button type="button" onClick={openCreate}>
          <PlusOutlined /> 新增规则
        </button>
      </div>

      <div className="mobile-bundle-list">
        {rules.map((rule) => (
          <article className="mobile-bundle-card" key={rule.id}>
            <div className="mobile-bundle-card-head">
              <div>
                <strong>{rule.name || `${rule.trigger_template_name} · 配套规则`}</strong>
                <small>主合同模板：{rule.trigger_template_name}</small>
              </div>
              <span className={`mobile-status ${rule.enabled ? "mobile-status-done" : "mobile-status-muted"}`}>
                {rule.enabled ? "启用" : "停用"}
              </span>
            </div>
            <div className="mobile-bundle-required">
              <span>必须配套模板</span>
              <strong>{rule.required_template_name}</strong>
            </div>
            <div className="mobile-bundle-actions">
              <button type="button" onClick={() => openEdit(rule)}>
                <EditOutlined /> 编辑
              </button>
              <button type="button" className="danger" onClick={() => remove(rule)}>
                <DeleteOutlined /> 删除
              </button>
            </div>
          </article>
        ))}
        {!loading && rules.length === 0 && <div className="mobile-empty-note">暂无合同包规则</div>}
      </div>

      <Modal
        open={open}
        title={editing ? "编辑合同包规则" : "新增合同包规则"}
        width={360}
        centered
        okText="保存"
        cancelText="取消"
        confirmLoading={saving}
        onOk={submit}
        onCancel={() => setOpen(false)}
        styles={{ body: { maxHeight: "68vh", overflowY: "auto" } }}
      >
        <Form form={form} layout="vertical" className="mobile-bundle-form">
          <Form.Item name="name" label="规则名称（可选）">
            <Input maxLength={120} placeholder="不填则自动生成" />
          </Form.Item>
          <Form.Item
            name="trigger_template_id"
            label="主合同模板"
            rules={[{ required: true, message: "请选择主合同模板" }]}
          >
            <Select showSearch optionFilterProp="label" options={triggerOptions} />
          </Form.Item>
          <Form.Item
            name="required_template_id"
            label="必须配套模板"
            rules={[{ required: true, message: "请选择必须配套模板" }]}
          >
            <Select showSearch optionFilterProp="label" options={requiredOptions} />
          </Form.Item>
          <Form.Item name="enabled" label="启用" valuePropName="checked">
            <Switch />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
}
