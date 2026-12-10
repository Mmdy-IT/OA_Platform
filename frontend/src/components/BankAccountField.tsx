import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AutoComplete,
  Button,
  Form,
  Input,
  Modal,
  Radio,
  Select,
  Space,
  Tag,
  message,
} from "antd";
import { PlusOutlined } from "@ant-design/icons";
import { ApiError, api } from "../api";
import type {
  ApprovalBankAccountValue,
  BankAccount,
  BankAccountInput,
  BankAccountType,
} from "../types";
import {
  BANK_ACCOUNT_TYPE_LABELS,
  bankAccountTail,
  toApprovalBankAccountValue,
} from "../approvalFormUtils";

const BANK_NAMES = [
  "中国工商银行",
  "中国农业银行",
  "中国银行",
  "中国建设银行",
  "交通银行",
  "中国邮政储蓄银行",
  "招商银行",
  "上海浦东发展银行",
  "兴业银行",
  "中国民生银行",
  "中国光大银行",
  "平安银行",
  "中信银行",
  "华夏银行",
  "广发银行",
  "恒丰银行",
  "浙商银行",
  "渤海银行",
  "北京银行",
  "上海银行",
  "江苏银行",
  "南京银行",
  "宁波银行",
  "杭州银行",
  "徽商银行",
  "农村商业银行",
];

interface BankAccountFormValues {
  account_type: BankAccountType;
  account_name: string;
  account_number: string;
  bank_name: string;
  region?: string;
  branch_name?: string;
  remark?: string;
}

interface BankAccountFieldProps {
  value?: unknown;
  requireBranch?: boolean;
  onChange: (value: ApprovalBankAccountValue | null) => void;
}

function snapshotFor(account: BankAccount): ApprovalBankAccountValue {
  return {
    account_id: account.id || undefined,
    account_type: account.account_type,
    account_name: account.account_name,
    account_number: account.account_number,
    bank_name: account.bank_name,
    region: account.region,
    branch_name: account.branch_name,
    remark: account.remark,
  };
}

function optionText(account: BankAccount): string {
  return `${account.account_name} ${
    BANK_ACCOUNT_TYPE_LABELS[account.account_type]
  } ${account.bank_name} ${account.account_number}`;
}

export function BankAccountField({
  value,
  requireBranch = false,
  onChange,
}: BankAccountFieldProps) {
  const [accounts, setAccounts] = useState<BankAccount[]>([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [editing, setEditing] = useState<BankAccount | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [form] = Form.useForm<BankAccountFormValues>();
  const accountType = Form.useWatch("account_type", form) || "personal";
  const selected = useMemo(() => toApprovalBankAccountValue(value), [value]);

  const refresh = useCallback(async () => {
    try {
      const response = await api.bankAccounts();
      setAccounts(response.items);
    } catch (caught) {
      message.error(
        caught instanceof ApiError ? caught.message : "收款账户读取失败",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const options = useMemo(() => {
    const list: BankAccount[] = [...accounts];
    if (
      selected &&
      !list.some((item) => item.account_number === selected.account_number)
    ) {
      list.unshift({
        id: 0,
        account_type: selected.account_type,
        account_name: selected.account_name,
        account_number: selected.account_number,
        bank_name: selected.bank_name,
        region: selected.region,
        branch_name: selected.branch_name,
        remark: selected.remark,
      });
    }
    return list.map((account) => ({
      value: account.account_number,
      label: `${account.account_name}｜${account.bank_name}（${bankAccountTail(
        account.account_number,
      )}）`,
      text: optionText(account),
      account,
    }));
  }, [accounts, selected]);

  const openAdd = () => {
    setEditing(null);
    form.setFieldsValue({
      account_type: "personal",
      account_name: "",
      account_number: "",
      bank_name: "",
      region: "",
      branch_name: "",
      remark: "",
    });
    setPickerOpen(false);
    setModalOpen(true);
  };

  const openEdit = (account: BankAccount) => {
    setEditing(account);
    form.setFieldsValue({
      account_type: account.account_type,
      account_name: account.account_name,
      account_number: account.account_number,
      bank_name: account.bank_name,
      region: account.region,
      branch_name: account.branch_name,
      remark: account.remark,
    });
    setPickerOpen(false);
    setModalOpen(true);
  };

  const submit = async () => {
    let values: BankAccountFormValues;
    try {
      values = await form.validateFields();
    } catch {
      return;
    }
    const payload: BankAccountInput = {
      account_type: values.account_type,
      account_name: values.account_name.trim(),
      account_number: values.account_number.replace(/\s+/g, ""),
      bank_name: values.bank_name.trim(),
      region: (values.region || "").trim(),
      branch_name: (values.branch_name || "").trim(),
      remark: (values.remark || "").trim(),
    };
    setSaving(true);
    try {
      const saved = editing
        ? await api.updateBankAccount(editing.id, payload)
        : await api.createBankAccount(payload);
      await refresh();
      onChange(snapshotFor(saved));
      setModalOpen(false);
      message.success(
        editing ? "收款账户已更新" : "账户已保存，下次发起可直接选择",
      );
    } catch (caught) {
      message.error(
        caught instanceof ApiError ? caught.message : "收款账户保存失败",
      );
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!editing) return;
    setDeleting(true);
    try {
      await api.deleteBankAccount(editing.id);
      if (selected?.account_number === editing.account_number) {
        onChange(null);
      }
      await refresh();
      setModalOpen(false);
      message.success("账户已删除，如需使用请重新填写");
    } catch (caught) {
      message.error(
        caught instanceof ApiError ? caught.message : "收款账户删除失败",
      );
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="bank-account-field">
      <Select
        value={selected?.account_number}
        options={options}
        placeholder="请选择收款账户"
        loading={loading}
        open={pickerOpen}
        onOpenChange={setPickerOpen}
        style={{ width: "100%" }}
        showSearch
        allowClear
        optionFilterProp="text"
        filterOption={(input, option) =>
          String(option?.text ?? "")
            .toLowerCase()
            .includes(input.trim().toLowerCase())
        }
        optionRender={(option) => {
          const account = (option.data as { account?: BankAccount }).account;
          if (!account) return null;
          return (
            <div className="bank-account-option">
              <div className="bank-account-option-main">
                <span className="bank-account-option-name">
                  {account.account_name}
                </span>
                <Tag className="bank-account-option-tag">
                  {BANK_ACCOUNT_TYPE_LABELS[account.account_type]}
                </Tag>
                <span className="bank-account-option-sub">
                  {account.bank_name}（{bankAccountTail(account.account_number)}）
                </span>
              </div>
              {account.id > 0 && (
                <Button
                  type="link"
                  size="small"
                  className="bank-account-option-edit"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={(event) => {
                    event.stopPropagation();
                    openEdit(account);
                  }}
                >
                  修改
                </Button>
              )}
            </div>
          );
        }}
        popupRender={(menu) => (
          <div className="bank-account-popup">
            {menu}
            <div
              className="bank-account-popup-footer"
              onMouseDown={(event) => event.preventDefault()}
            >
              <Button
                type="link"
                size="small"
                icon={<PlusOutlined />}
                onClick={openAdd}
              >
                添加账户
              </Button>
              <span className="bank-account-popup-tip">已保存账户仅自己可见</span>
            </div>
          </div>
        )}
        onChange={(next) => {
          const text = String(next ?? "");
          if (!text) {
            onChange(null);
            return;
          }
          const matched = options.find((item) => item.value === text);
          if (matched) onChange(snapshotFor(matched.account));
        }}
      />
      <Modal
        title={editing ? "修改账户" : "添加账户"}
        open={modalOpen}
        width={560}
        className="bank-account-modal"
        forceRender
        onCancel={() => setModalOpen(false)}
        maskClosable={false}
        footer={
          <div className="bank-account-modal-footer">
            {editing ? (
              <Button danger loading={deleting} onClick={remove}>
                删除账户
              </Button>
            ) : (
              <span />
            )}
            <Space>
              <Button onClick={() => setModalOpen(false)}>取消</Button>
              <Button type="primary" loading={saving} onClick={submit}>
                确定
              </Button>
            </Space>
          </div>
        }
      >
        <Form form={form} layout="vertical" requiredMark={false}>
          <Form.Item
            name="account_type"
            label="账户类型"
            rules={[{ required: true, message: "请选择账户类型" }]}
          >
            <Radio.Group
              options={[
                { label: "个人账户", value: "personal" },
                { label: "对公账户", value: "corporate" },
              ]}
            />
          </Form.Item>
          <div className="bank-account-form-row">
            <Form.Item
              name="account_name"
              label="户名"
              rules={[
                { required: true, message: "请输入户名" },
                { max: 120, message: "户名不超过 120 个字符" },
              ]}
            >
              <Input
                placeholder={
                  accountType === "corporate"
                    ? "请输入收款单位全称"
                    : "请输入收款人姓名"
                }
              />
            </Form.Item>
            <Form.Item
              name="account_number"
              label="账号"
              rules={[
                { required: true, message: "请输入账号" },
                {
                  validator: (_, inputValue) => {
                    const digits = String(inputValue ?? "").replace(/\s+/g, "");
                    if (!digits) return Promise.resolve();
                    if (
                      !/^\d{8,32}$/.test(digits)
                    ) {
                      return Promise.reject("银行账号需为 8-32 位数字");
                    }
                    return Promise.resolve();
                  },
                },
              ]}
            >
              <Input placeholder="请输入收款人账号" />
            </Form.Item>
          </div>
          <Form.Item
            name="bank_name"
            label="银行"
            rules={[{ required: true, message: "请选择或输入开户银行" }]}
          >
            <AutoComplete
              options={BANK_NAMES.map((name) => ({ value: name }))}
              placeholder="请选择银行"
              filterOption={(input, option) =>
                String(option?.value ?? "")
                  .toLowerCase()
                  .includes(input.trim().toLowerCase())
              }
            />
          </Form.Item>
          <Form.Item name="region" label="银行所在地区">
            <Input placeholder="请输入城市名（建议填写，确保付款成功）" />
          </Form.Item>
          <Form.Item
            name="branch_name"
            label="银行支行"
            rules={[
              { required: requireBranch, message: "请输入开户支行全称" },
              { max: 255, message: "支行名称过长" },
            ]}
          >
            <Input placeholder="请输入开户支行全称（建议填写，确保付款成功）" />
          </Form.Item>
          <Form.Item name="remark" label="备注">
            <Input placeholder="请填写" maxLength={255} />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
}
