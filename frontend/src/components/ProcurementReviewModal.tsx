import { Button, Input, Modal, Space, message } from "antd";
import { useEffect, useState } from "react";
import { api, ApiError } from "../api";

export interface ProcurementReviewTarget {
  type: "requirement" | "order" | "admission";
  id: number;
  title: string;
}

interface ProcurementReviewModalProps {
  target: ProcurementReviewTarget | null;
  onClose: () => void;
  onDone: () => void;
}

export function ProcurementReviewModal({
  target,
  onClose,
  onDone,
}: ProcurementReviewModalProps) {
  const [comment, setComment] = useState("");
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (target) setComment("");
  }, [target]);

  const submit = async (approved: boolean) => {
    if (!target) return;
    setLoading(true);
    try {
      if (target.type === "requirement") {
        await api.reviewPurchaseRequirement(target.id, approved, comment);
      } else if (target.type === "order") {
        await api.reviewPurchaseOrder(target.id, approved, comment);
      } else {
        await api.reviewSupplierAdmission(target.id, approved, comment);
      }
      message.success(approved ? "审批已通过" : "审批已驳回");
      onClose();
      onDone();
    } catch (error) {
      message.error(error instanceof ApiError ? error.message : "审批失败");
    } finally {
      setLoading(false);
    }
  };

  return (
    <Modal
      open={Boolean(target)}
      title={target ? `审批 · ${target.title}` : "审批"}
      onCancel={onClose}
      footer={
        <Space>
          <Button onClick={onClose}>取消</Button>
          <Button danger loading={loading} onClick={() => submit(false)}>
            驳回
          </Button>
          <Button type="primary" loading={loading} onClick={() => submit(true)}>
            通过
          </Button>
        </Space>
      }
    >
      <Input.TextArea
        rows={4}
        value={comment}
        onChange={(event) => setComment(event.target.value)}
        placeholder="填写审批意见（驳回时建议说明原因）"
      />
    </Modal>
  );
}
