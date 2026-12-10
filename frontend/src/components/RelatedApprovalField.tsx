import { useCallback, useMemo, useState } from "react";
import { Button, Empty, Input, Modal, Spin, Tag, message } from "antd";
import { DeleteOutlined, DownOutlined } from "@ant-design/icons";
import { ApiError, api } from "../api";
import type { ApprovalRelatedValue, RelatedApprovalScope } from "../types";
import {
  relatedApprovalMeta,
  relatedApprovalStatusLabel,
  toApprovalRelatedValue,
} from "../approvalFormUtils";

const STATUS_COLORS: Record<string, string> = {
  pending: "processing",
  approved: "success",
  rejected: "error",
  canceled: "default",
};

interface RelatedApprovalFieldProps {
  value?: unknown;
  scopes: RelatedApprovalScope[];
  scopeEnabled: boolean;
  onlyApproved: boolean;
  onChange: (value: ApprovalRelatedValue | null) => void;
}

export function RelatedApprovalField({
  value,
  scopes,
  scopeEnabled,
  onlyApproved,
  onChange,
}: RelatedApprovalFieldProps) {
  const selected = useMemo(() => toApprovalRelatedValue(value), [value]);
  const [modalOpen, setModalOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [options, setOptions] = useState<ApprovalRelatedValue[]>([]);
  const [picked, setPicked] = useState(0);

  const fetchOptions = useCallback(
    async (keyword: string) => {
      setLoading(true);
      try {
        const response = await api.relatedApprovalOptions({
          scopes,
          only_approved: onlyApproved,
          query: keyword,
        });
        setOptions(response.items);
      } catch (caught) {
        message.error(
          caught instanceof ApiError ? caught.message : "可关联审批读取失败",
        );
      } finally {
        setLoading(false);
      }
    },
    // 仅在弹窗内主动查询时调用，无需跟随配置变化重新请求。
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [onlyApproved],
  );

  const openPicker = () => {
    setPicked(selected?.request_id || 0);
    setOptions([]);
    setModalOpen(true);
    void fetchOptions("");
  };

  const confirm = () => {
    const matched = options.find((item) => item.request_id === picked);
    if (!matched) {
      message.warning("请选择要关联的审批单");
      return;
    }
    onChange(matched);
    setModalOpen(false);
  };

  return (
    <div className="related-approval-field">
      {selected ? (
        <div className="related-approval-card">
          <div className="related-approval-card-head">
            <span className="related-approval-card-title">{selected.title}</span>
            <Tag color={STATUS_COLORS[selected.status] || "default"}>
              {relatedApprovalStatusLabel(selected.status)}
            </Tag>
          </div>
          <div className="related-approval-card-meta">
            {relatedApprovalMeta(selected)}
          </div>
          {selected.fields.length > 0 && (
            <div className="related-approval-card-fields">
              {selected.fields.map((item) => (
                <div className="related-approval-card-row" key={item.label}>
                  <span className="related-approval-card-label">{item.label}</span>
                  <span className="related-approval-card-value">{item.value}</span>
                </div>
              ))}
            </div>
          )}
          <div className="related-approval-card-actions">
            <Button type="link" size="small" onClick={openPicker}>
              重新选择
            </Button>
            <Button
              type="link"
              size="small"
              danger
              icon={<DeleteOutlined />}
              onClick={() => onChange(null)}
            >
              移除
            </Button>
          </div>
        </div>
      ) : (
        <div className="related-approval-trigger" onClick={openPicker}>
          <span className="related-approval-trigger-text">请选择关联审批</span>
          <DownOutlined className="related-approval-trigger-icon" />
        </div>
      )}
      <Modal
        title="选择关联审批"
        open={modalOpen}
        width={760}
        className="related-approval-modal"
        okText="确定"
        cancelText="取消"
        onOk={confirm}
        onCancel={() => setModalOpen(false)}
      >
        <Input.Search
          placeholder="搜索审批标题、单号或提交人"
          allowClear
          enterButton
          onSearch={(keyword) => void fetchOptions(keyword)}
        />
        <Spin spinning={loading}>
          <div className="related-approval-list">
            {options.length === 0 ? (
              loading ? (
                <div className="related-approval-loading" />
              ) : (
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description={
                  scopeEnabled ? "该范围内暂无可关联的审批单" : "暂无可关联的审批单"
                }
              />
              )
            ) : (
              options.map((item) => (
                <div
                  key={item.request_id}
                  className={`related-approval-item${
                    picked === item.request_id ? " is-active" : ""
                  }`}
                  onClick={() => setPicked(item.request_id)}
                >
                  <span className="related-approval-radio" />
                  <div className="related-approval-item-main">
                    <div className="related-approval-item-title">
                      <span>{item.title}</span>
                      <Tag color={STATUS_COLORS[item.status] || "default"}>
                        {relatedApprovalStatusLabel(item.status)}
                      </Tag>
                    </div>
                    <div className="related-approval-item-meta">
                      {relatedApprovalMeta(item)}
                    </div>
                    {item.fields.length > 0 && (
                      <div className="related-approval-item-fields">
                        {item.fields.map((field) => (
                          <span key={field.label}>
                            {field.label}：{field.value}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </Spin>
        <p className="related-approval-tip">
          仅可选择本人发起或参与过的审批单
          {onlyApproved ? "；已限定为审批通过的单据" : ""}
        </p>
      </Modal>
    </div>
  );
}
