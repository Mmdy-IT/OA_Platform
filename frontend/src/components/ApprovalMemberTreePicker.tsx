import {
  DownOutlined,
  RightOutlined,
  TeamOutlined,
} from "@ant-design/icons";
import { Input, Tree, message } from "antd";
import type { DataNode } from "antd/es/tree";
import { useMemo, useState } from "react";
import type {
  ApprovalDepartmentMember,
  ApprovalDepartmentNode,
} from "../types";

interface ApprovalMemberTreePickerProps {
  value: number[];
  onChange: (value: number[]) => void;
  departments: ApprovalDepartmentNode[];
  loading?: boolean;
  maxCount?: number;
  placeholder?: string;
  selectedLabels?: string[];
}

function departmentNodesToTree(
  nodes: ApprovalDepartmentNode[],
): DataNode[] {
  return nodes.map((node) => ({
    key: node.key,
    title: node.title,
    children: [
      ...departmentNodesToTree(node.children),
      ...node.members.map((member) => ({
        key: `user:${member.id}`,
        title: member.job_title
          ? `${member.display_name} · ${member.job_title}`
          : member.display_name,
        isLeaf: true,
      })),
    ],
  }));
}

function filterDepartmentTree(
  nodes: ApprovalDepartmentNode[],
  keyword: string,
): ApprovalDepartmentNode[] {
  const query = keyword.trim().toLowerCase();
  if (!query) return nodes;

  const filterNode = (
    node: ApprovalDepartmentNode,
  ): ApprovalDepartmentNode | null => {
    const children = node.children
      .map(filterNode)
      .filter((item): item is ApprovalDepartmentNode => Boolean(item));
    const members = node.members.filter((member: ApprovalDepartmentMember) => {
      const text =
        `${member.display_name} ${member.job_title} ${member.department}`
          .toLowerCase();
      return text.includes(query);
    });
    if (
      node.title.toLowerCase().includes(query) ||
      children.length > 0 ||
      members.length > 0
    ) {
      return { ...node, children, members };
    }
    return null;
  };

  return nodes
    .map(filterNode)
    .filter((item): item is ApprovalDepartmentNode => Boolean(item));
}

export function ApprovalMemberTreePicker({
  value,
  onChange,
  departments,
  loading = false,
  maxCount,
  placeholder = "请选择成员",
  selectedLabels = [],
}: ApprovalMemberTreePickerProps) {
  const [open, setOpen] = useState(false);
  const [keyword, setKeyword] = useState("");
  const treeData = useMemo(
    () => departmentNodesToTree(filterDepartmentTree(departments, keyword)),
    [departments, keyword],
  );
  const checkedKeys = value.map((id) => `user:${id}`);

  const handleCheck = (checked: unknown) => {
    const keys: string[] = Array.isArray(checked)
      ? (checked as string[])
      : ((checked as { checked?: string[] })?.checked || []);
    const ids = keys
      .filter((key) => key.startsWith("user:"))
      .map((key) => Number(key.slice(5)))
      .filter((id) => Number.isFinite(id) && id > 0);
    if (maxCount && ids.length > maxCount) {
      message.warning(`最多选择 ${maxCount} 名成员`);
      return;
    }
    onChange(ids);
  };

  return (
    <div className={`approval-member-tree-picker ${open ? "is-open" : ""}`}>
      <button
        type="button"
        className="approval-member-tree-trigger"
        onClick={() => setOpen((current) => !current)}
      >
        <span>
          <TeamOutlined />
          {value.length || selectedLabels.some(Boolean)
            ? selectedLabels.filter(Boolean).join("、") ||
              `已选 ${value.length} 名成员`
            : placeholder}
        </span>
        {open ? <DownOutlined /> : <RightOutlined />}
      </button>
      {open && (
        <div className="approval-member-tree-panel">
          <Input.Search
            allowClear
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
            placeholder="搜索部门或成员姓名"
          />
          <div className="approval-member-tree-body">
            {loading ? (
              <div className="approval-member-tree-empty">部门加载中…</div>
            ) : treeData.length ? (
              <Tree
                checkable
                blockNode
                showLine
                treeData={treeData}
                checkedKeys={checkedKeys}
                onCheck={handleCheck}
              />
            ) : (
              <div className="approval-member-tree-empty">
                暂无匹配的部门或成员
              </div>
            )}
          </div>
          <div className="approval-member-tree-summary">
            已选 {value.length} 名人员
            {maxCount ? ` · 最多 ${maxCount} 名` : ""}
          </div>
        </div>
      )}
    </div>
  );
}
