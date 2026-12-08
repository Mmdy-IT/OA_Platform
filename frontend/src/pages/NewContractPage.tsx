import { ArrowLeftOutlined, ReadOutlined } from "@ant-design/icons";
import { Alert, Button, Modal, Result, Skeleton, message } from "antd";
import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { api, ApiError } from "../api";
import { ContractComposer } from "../components/ContractComposer";
import { PageHeader } from "../components/PageHeader";
import type {
  BundleRequirement,
  ContractTableAdjustments,
  Template,
} from "../types";
import { isUniversalCategory } from "../utils";

export function NewContractPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const requestedTemplateId = Number(searchParams.get("template"));
  const [selected, setSelected] = useState<Template | null>(null);
  const [draftId, setDraftId] = useState<number | null>(null);
  const [contractNo, setContractNo] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [bundleRequirements, setBundleRequirements] = useState<
    BundleRequirement[]
  >([]);

  useEffect(() => {
    let active = true;
    if (!requestedTemplateId) {
      setLoading(false);
      setError("请先从「发起审批」选择合同模板");
      return;
    }
    api
      .templates()
      .then((result) => {
        if (!active) return;
        const template = result.items.find(
          (item) =>
            item.id === requestedTemplateId &&
            !isUniversalCategory(item.category),
        );
        if (template) setSelected(template);
        else setError("合同模板不存在、已归档或不可直接发起");
      })
      .catch((caught) => {
        if (active) {
          setError(
            caught instanceof ApiError ? caught.message : "模板加载失败",
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [requestedTemplateId]);

  useEffect(() => {
    if (!selected) {
      setBundleRequirements([]);
      return;
    }
    let active = true;
    api
      .bundleRequirements(selected.id)
      .then((result) => {
        if (active) setBundleRequirements(result.items);
      })
      .catch(() => {
        if (active) setBundleRequirements([]);
      });
    return () => {
      active = false;
    };
  }, [selected?.id]);

  const ensureDraft = async (
    title: string,
    values: Record<string, string>,
    tableAdjustments: ContractTableAdjustments,
  ) => {
    if (!selected) throw new Error("请选择合同模板");
    if (draftId) {
      const updated = await api.updateContract(draftId, {
        title,
        field_values: values,
        table_adjustments: tableAdjustments,
      });
      setContractNo(updated.contract_no);
      return draftId;
    }
    const created = await api.createContractBundle({
      template_id: selected.id,
      title,
      field_values: values,
      table_adjustments: tableAdjustments,
    });
    setDraftId(created.id);
    setContractNo(created.contract_no);
    return created.id;
  };

  const saveDraft = async (
    title: string,
    values: Record<string, string>,
    tableAdjustments: ContractTableAdjustments,
  ) => {
    try {
      const id = await ensureDraft(title, values, tableAdjustments);
      const ensured = await api.ensureBundleCompanions(id);
      message.success("合同草稿已保存");
      if (ensured.next_contract_id) {
        const nextId = ensured.next_contract_id;
        Modal.info({
          title: "请先填写通用合同模板",
          content:
            "该合同属于合同包，请先填写并保存通用合同模板，再保存或提交主合同。",
          okText: "去填写通用合同",
          onOk: () => navigate(`/contracts/${nextId}/edit`),
        });
        return;
      }
      navigate(`/contracts/${id}`);
    } catch (caught) {
      message.error(
        caught instanceof ApiError ? caught.message : "保存失败，请稍后重试",
      );
    }
  };

  const submitReview = async (
    title: string,
    values: Record<string, string>,
    tableAdjustments: ContractTableAdjustments,
    approverSelections: Record<string, number[]>,
  ) => {
    try {
      const id = await ensureDraft(title, values, tableAdjustments);
      const ensured = await api.ensureBundleCompanions(id);
      if (ensured.next_contract_id) {
        const nextId = ensured.next_contract_id;
        message.warning("主合同已保存，请先填写通用合同模板");
        Modal.info({
          title: "请先填写通用合同模板",
          content:
            "该合同属于合同包，请先填写并保存通用合同模板，再保存或提交主合同。",
          okText: "去填写通用合同",
          onOk: () => navigate(`/contracts/${nextId}/edit`),
        });
        return;
      }
      await api.submitContract(id, approverSelections);
      message.success("合同已提交法务审核");
      navigate(`/contracts/${id}`);
    } catch (caught) {
      message.error(
        caught instanceof ApiError ? caught.message : "提交失败，请稍后重试",
      );
    }
  };

  if (loading) {
    return (
      <div className="page-stack">
        <Skeleton active paragraph={{ rows: 4 }} />
        <div className="panel">
          <Skeleton active paragraph={{ rows: 10 }} />
        </div>
      </div>
    );
  }

  if (!selected) {
    return (
      <Result
        status="warning"
        title="无法开始起草"
        subTitle={error || "请先从「发起审批」选择合同模板"}
        extra={
          <Button type="primary" onClick={() => navigate("/approvals/launch")}>
            返回发起审批
          </Button>
        }
      />
    );
  }

  return (
    <div className="page-stack">
      <PageHeader
        eyebrow={draftId ? "EDIT DRAFT" : "NEW CONTRACT"}
        title="起草合同"
        description="按模板填写业务空白项，右侧将实时生成合同预览。"
        actions={
          <>
            <Button
              icon={<ReadOutlined />}
              onClick={() =>
                window.location.assign("/docs/contract-creation-tutorial.html")
              }
            >
              阅读教程
            </Button>
            <Button
              icon={<ArrowLeftOutlined />}
              onClick={() => navigate("/approvals/launch")}
            >
              返回列表
            </Button>
          </>
        }
      />
      {bundleRequirements.length > 0 && (
        <Alert
          type="warning"
          showIcon
          message="该模板需要同时签署配套合同"
          description={`主合同首次保存后会生成配套合同草稿：${bundleRequirements
            .map((item) => item.name)
            .join("、")}。请先填写并保存通用合同模板，再保存或提交主合同；全部合同审核通过后才可下载 PDF。`}
        />
      )}
      <ContractComposer
        template={selected}
        contractNo={contractNo || undefined}
        contractId={draftId ?? undefined}
        onEnsureAttachmentContract={async (
          currentTitle,
          currentValues,
          currentAdjustments,
        ) => ensureDraft(currentTitle, currentValues, currentAdjustments)}
        onChangeTemplate={() => navigate("/approvals/launch")}
        backAction={
          <Button size="large" onClick={() => navigate("/approvals/launch")}>
            取消
          </Button>
        }
        onSaveDraft={saveDraft}
        onLoadApproverOptions={async (title, values, tableAdjustments) => {
          const id = await ensureDraft(title, values, tableAdjustments);
          const result = await api.contractApproverRequirements(id);
          return result.items;
        }}
        onSubmitReview={submitReview}
      />
    </div>
  );
}
