import {
  DownloadOutlined,
  EyeOutlined,
  FileTextOutlined,
  PaperClipOutlined,
} from "@ant-design/icons";
import { Button, Modal, message } from "antd";
import { useEffect, useRef, useState } from "react";
import type { UploadedApprovalFile } from "../approvalFormUtils";
import { api, ApiError } from "../api";

function formatSize(size: number): string {
  if (!Number.isFinite(size) || size <= 0) return "未知大小";
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / 1024 / 1024).toFixed(2)} MB`;
}

function fileKind(file: UploadedApprovalFile): "image" | "pdf" | "other" {
  const type = String(file.content_type || "").toLowerCase();
  const name = String(file.name || file.stored_name || "").toLowerCase();
  if (type.startsWith("image/") || /\.(png|jpe?g|gif|webp|bmp|svg)$/.test(name)) {
    return "image";
  }
  if (type === "application/pdf" || name.endsWith(".pdf")) return "pdf";
  return "other";
}

function saveBlobUrl(url: string, name: string) {
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
}

export function ApprovalAttachmentView({
  requestId,
  files,
}: {
  requestId: number;
  files: UploadedApprovalFile[];
}) {
  const [previewFile, setPreviewFile] = useState<UploadedApprovalFile | null>(
    null,
  );
  const [previewUrl, setPreviewUrl] = useState("");
  const [loadingName, setLoadingName] = useState("");
  const objectUrlRef = useRef("");

  const revokePreview = () => {
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = "";
    }
    setPreviewUrl("");
  };

  useEffect(() => {
    return () => {
      if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current);
    };
  }, []);

  const openPreview = async (file: UploadedApprovalFile) => {
    setLoadingName(file.stored_name);
    try {
      const blob = await api.fetchGenericApprovalFile(
        requestId,
        file.stored_name,
      );
      revokePreview();
      const url = URL.createObjectURL(blob);
      objectUrlRef.current = url;
      setPreviewUrl(url);
      setPreviewFile(file);
    } catch (caught) {
      message.error(
        caught instanceof ApiError ? caught.message : "附件加载失败",
      );
    } finally {
      setLoadingName("");
    }
  };

  const download = async (file: UploadedApprovalFile) => {
    setLoadingName(file.stored_name);
    try {
      const blob = await api.fetchGenericApprovalFile(
        requestId,
        file.stored_name,
        true,
      );
      const url = URL.createObjectURL(blob);
      saveBlobUrl(url, file.name || file.stored_name);
      window.setTimeout(() => URL.revokeObjectURL(url), 2000);
    } catch (caught) {
      message.error(
        caught instanceof ApiError ? caught.message : "附件下载失败",
      );
    } finally {
      setLoadingName("");
    }
  };

  if (!files.length) {
    return <span className="approval-attachment-empty">暂无附件</span>;
  }

  const kind = previewFile ? fileKind(previewFile) : "other";

  return (
    <div className="approval-attachment-view">
      {files.map((file) => (
        <div className="approval-attachment-item" key={file.stored_name}>
          <span className="approval-attachment-icon">
            <PaperClipOutlined />
          </span>
          <div className="approval-attachment-meta">
            <strong title={file.name}>{file.name}</strong>
            <span>{formatSize(file.size)}</span>
          </div>
          <Button
            type="link"
            size="small"
            icon={<EyeOutlined />}
            loading={loadingName === file.stored_name}
            onClick={() => void openPreview(file)}
          >
            预览
          </Button>
          <Button
            type="link"
            size="small"
            icon={<DownloadOutlined />}
            onClick={() => void download(file)}
          >
            下载
          </Button>
        </div>
      ))}

      <Modal
        open={!!previewFile}
        title={previewFile?.name || "附件预览"}
        width="min(900px, 94vw)"
        footer={
          <Button
            icon={<DownloadOutlined />}
            onClick={() => {
              if (previewUrl && previewFile) {
                saveBlobUrl(previewUrl, previewFile.name);
              }
            }}
          >
            下载文件
          </Button>
        }
        onCancel={() => {
          setPreviewFile(null);
          revokePreview();
        }}
        destroyOnHidden
      >
        {kind === "image" && previewUrl ? (
          <div className="approval-attachment-preview-image">
            <img src={previewUrl} alt={previewFile?.name || "附件预览"} />
          </div>
        ) : kind === "pdf" && previewUrl ? (
          <iframe
            className="approval-attachment-preview-frame"
            src={previewUrl}
            title={previewFile?.name || "PDF 预览"}
          />
        ) : (
          <div className="approval-attachment-preview-fallback">
            <FileTextOutlined />
            <strong>{previewFile?.name}</strong>
            <span>该文件类型暂不支持在线预览，请下载后查看。</span>
          </div>
        )}
      </Modal>
    </div>
  );
}
