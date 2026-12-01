import { EditOutlined, PlusOutlined, SearchOutlined } from "@ant-design/icons";
import { Button, Form, Input, Modal, message } from "antd";
import { useEffect, useMemo, useState } from "react";
import { api, ApiError } from "../api";
import type { PartyInfo } from "../types";

const LABELS: Record<keyof PartyInfo, string> = {
  party_type: "主体类型",
  party_no: "主体编号",
  entity_name: "主体名称",
  unified_social_credit_code: "统一社会信用代码",
  account_name: "户名",
  bank_name: "开户行",
  bank_branch_code: "行号",
  tax_number: "税号",
  contact_address: "联系地址",
  contact_phone: "联系方式",
};

export function MobilePartyPage({ partyType }: { partyType: "甲方" | "乙方" }) {
  const isPartyA = partyType === "甲方";
  const [items, setItems] = useState<PartyInfo[]>([]);
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<PartyInfo | null>(null);
  const [saving, setSaving] = useState(false);
  const [form] = Form.useForm<PartyInfo>();

  const load = async () => {
    setLoading(true);
    try {
      const result = await api.parties("", partyType);
      setItems(result.items);
    } catch (caught) {
      message.error(caught instanceof ApiError ? caught.message : "主体信息加载失败");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [partyType]);

  const filtered = useMemo(() => {
    const text = query.trim().toLowerCase();
    if (!text) return items;
    return items.filter((item) =>
      [item.entity_name, item.unified_social_credit_code, item.contact_address]
        .join(" ")
        .toLowerCase()
        .includes(text),
    );
  }, [items, query]);

  const openCreate = () => {
    setEditing(null);
    form.resetFields();
    form.setFieldsValue({ party_type: partyType });
    setOpen(true);
  };

  const openEdit = (record: PartyInfo) => {
    setEditing(record);
    form.setFieldsValue(record);
    setOpen(true);
  };

  const submit = async () => {
    try {
      const values = await form.validateFields();
      setSaving(true);
      const payload = { ...values, party_type: partyType };
      if (editing) {
        await api.updateParty(editing.unified_social_credit_code, payload);
        message.success("主体信息已更新");
      } else {
        await api.createParty(payload);
        message.success("主体信息已新增");
      }
      setOpen(false);
      setEditing(null);
      form.resetFields();
      await load();
    } catch (caught) {
      if (caught instanceof ApiError) message.error(caught.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mobile-page-body">
      <div className="mobile-party-toolbar">
        <div className="mobile-search">
          <SearchOutlined />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={`搜索${partyType}主体名称`}
          />
        </div>
        <button type="button" className="mobile-party-add" onClick={openCreate}>
          <PlusOutlined /> 新增
        </button>
      </div>

      <div className="mobile-section-head mobile-list-head">
        <div><span>PARTY DIRECTORY</span><h3>{partyType}主体信息</h3></div>
        <span className="mobile-muted-count">{loading ? "加载中…" : `${filtered.length} 个主体`}</span>
      </div>

      <div className="mobile-party-list">
        {filtered.map((item) => (
          <article className="mobile-party-card" key={item.unified_social_credit_code || item.entity_name}>
            <div className="mobile-party-card-head">
              <div>
                <strong>{item.entity_name}</strong>
                <small>{item.unified_social_credit_code || "未填写信用代码"}</small>
              </div>
              <button type="button" onClick={() => openEdit(item)} aria-label="编辑">
                <EditOutlined />
              </button>
            </div>
            <div className="mobile-party-meta">
              {isPartyA && <div><span>主体编号</span><strong>{item.party_no || "—"}</strong></div>}
              <div><span>开户行</span><strong>{item.bank_name || "—"}</strong></div>
              <div><span>联系人</span><strong>{item.contact_phone || "—"}</strong></div>
            </div>
            <p>{item.contact_address || "未填写联系地址"}</p>
          </article>
        ))}
        {!loading && filtered.length === 0 && <div className="mobile-empty-note">暂无主体信息</div>}
      </div>

      <Modal
        open={open}
        title={editing ? `编辑${partyType}主体` : `新增${partyType}主体`}
        width={360}
        centered
        okText="提交"
        cancelText="取消"
        confirmLoading={saving}
        onOk={submit}
        onCancel={() => {
          setOpen(false);
          setEditing(null);
        }}
        styles={{ body: { maxHeight: "64vh", overflowY: "auto" } }}
      >
        <Form form={form} layout="vertical" className="mobile-party-form">
          {isPartyA && (
            <Form.Item name="party_no" label={LABELS.party_no} rules={[{ required: true, message: "请输入主体编号" }]}>
              <Input maxLength={20} placeholder="例如：MMDY-CG" />
            </Form.Item>
          )}
          <Form.Item name="entity_name" label={LABELS.entity_name} rules={[{ required: true, message: "请输入主体名称" }]}>
            <Input maxLength={255} />
          </Form.Item>
          <Form.Item name="unified_social_credit_code" label={LABELS.unified_social_credit_code} rules={[{ required: true, message: "请输入统一社会信用代码" }]}>
            <Input maxLength={64} />
          </Form.Item>
          <Form.Item name="account_name" label={LABELS.account_name} rules={[{ required: true, message: "请输入户名" }]}>
            <Input maxLength={255} />
          </Form.Item>
          <Form.Item name="bank_name" label={LABELS.bank_name} rules={[{ required: true, message: "请输入开户行" }]}>
            <Input maxLength={255} />
          </Form.Item>
          <Form.Item name="bank_branch_code" label={LABELS.bank_branch_code} rules={[{ required: true, message: "请输入行号" }]}>
            <Input maxLength={64} />
          </Form.Item>
          <Form.Item name="tax_number" label={LABELS.tax_number} rules={[{ required: true, message: "请输入税号" }]}>
            <Input maxLength={64} />
          </Form.Item>
          <Form.Item name="contact_address" label={LABELS.contact_address} rules={[{ required: true, message: "请输入联系地址" }]}>
            <Input maxLength={500} />
          </Form.Item>
          <Form.Item name="contact_phone" label={LABELS.contact_phone}>
            <Input maxLength={100} />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
}
