import {
  ApartmentOutlined,
  DownOutlined,
  RightOutlined,
} from "@ant-design/icons";
import { Input, Tree } from "antd";
import type { DataNode } from "antd/es/tree";
import { useMemo, useState } from "react";
import type { Key } from "react";
import type { ApprovalDepartmentNode } from "../types";
import { departmentLeafLabel, toDepartmentValue } from "../approvalFormUtils";

interface DepartmentTreePickerProps {
  value: unknown;
  onChange: (value: string | string[] | null) => void;
  departments: ApprovalDepartmentNode[];
  multiple?: boolean;
  leafOnly?: boolean;
  loading?: boolean;
  placeholder?: string;
}

function selectedPaths(value: unknown, multiple: boolean): string[] {
  const picked = toDepartmentValue(value, multiple);
  if (!picked) return [];
  return Array.isArray(picked) ? picked : [picked];
}

function containsSelected(
  node: ApprovalDepartmentNode,
  paths: string[],
): boolean {
  return (
    paths.includes(node.value) ||
    (node.children || []).some((child) => containsSelected(child, paths))
  );
}

function filterTree(
  nodes: ApprovalDepartmentNode[],
  keyword: string,
): ApprovalDepartmentNode[] {
  const query = keyword.trim().toLowerCase();
  return nodes
    .map((node) => {
      const children = filterTree(node.children || [], keyword);
      const matched =
        !query ||
        `${node.title} ${node.value}`.toLowerCase().includes(query);
      if (!matched && !children.length) return null;
      return { ...node, children };
    })
    .filter((node): node is ApprovalDepartmentNode => Boolean(node));
}

function buildTreeData(
  nodes: ApprovalDepartmentNode[],
  leafOnly: boolean,
  multiple: boolean,
): DataNode[] {
  return nodes
    .filter((node) => String(node.value || "").trim())
    .map((node) => {
      const children = buildTreeData(node.children || [], leafOnly, multiple);
      const pickable = !leafOnly || children.length === 0;
      return {
        key: node.key,
        title: node.title,
        children,
        selectable: multiple ? false : pickable,
        disableCheckbox: leafOnly && children.length > 0,
      } satisfies DataNode;
    });
}

export function DepartmentTreePicker({
  value,
  onChange,
  departments,
  multiple = false,
  leafOnly = true,
  loading = false,
  placeholder = "请选择部门",
}: DepartmentTreePickerProps) {
  const paths = useMemo(
    () => selectedPaths(value, multiple),
    [value, multiple],
  );
  const [open, setOpen] = useState(false);
  const [keyword, setKeyword] = useState("");
  const [expandedKeys, setExpandedKeys] = useState<React.Key[]>([]);
  const [autoExpandParent, setAutoExpandParent] = useState(true);

  const searched = useMemo(
    () => filterTree(departments, keyword),
    [departments, keyword],
  );
  const treeData = useMemo(
    () => buildTreeData(searched, leafOnly, multiple),
    [searched, leafOnly, multiple],
  );
  // 已选部门所在的分支默认展开，搜索时一并展开命中分支。
  const expandedMerged = useMemo(() => {
    const required = searched
      .filter((node) => containsSelected(node, paths))
      .map((node) => node.key);
    return Array.from(new Set([...expandedKeys, ...required]));
  }, [searched, expandedKeys, paths]);

  const labels = paths.map(departmentLeafLabel);
  const nodeKeys = paths.map((path) => `dept:${path}`);

  const handleSelect = (keys: React.Key[]) => {
    if (multiple || !keys.length) return;
    const path = String(keys[0]).replace(/^dept:/, "").trim();
    if (!path) return;
    onChange(path);
    setOpen(false);
  };

  const handleCheck = (checked: unknown) => {
    const keys: React.Key[] = Array.isArray(checked)
      ? (checked as React.Key[])
      : ((checked as { checked?: React.Key[] })?.checked || []);
    const next = Array.from(
      new Set(
        keys
          .filter((key) => String(key).startsWith("dept:"))
          .map((key) => String(key).slice(5).trim())
          .filter(Boolean),
      ),
    );
    onChange(next.length ? next : null);
  };

  return (
    <div className={`department-tree-picker ${open ? "is-open" : ""}`}>
      <button
        type="button"
        className="department-tree-trigger"
        onClick={() => setOpen((current) => !current)}
      >
        <span>
          <ApartmentOutlined />
          {labels.length ? labels.join("、") : placeholder}
        </span>
        {open ? <DownOutlined /> : <RightOutlined />}
      </button>
      {open && (
        <div className="department-tree-panel">
          <Input.Search
            allowClear
            value={keyword}
            onChange={(event) => {
              setKeyword(event.target.value);
              setAutoExpandParent(true);
            }}
            placeholder="搜索部门名称或路径"
          />
          <div className="department-tree-body">
            {loading ? (
              <div className="department-tree-empty">部门加载中…</div>
            ) : treeData.length ? (
              <Tree
                blockNode
                showLine
                checkable={multiple}
                checkStrictly
                selectable={!multiple}
                treeData={treeData}
                checkedKeys={multiple ? nodeKeys : undefined}
                selectedKeys={multiple ? undefined : nodeKeys}
                expandedKeys={expandedMerged}
                autoExpandParent={autoExpandParent}
                onExpand={(keys) => {
                  setExpandedKeys(keys);
                  setAutoExpandParent(false);
                }}
                onCheck={multiple ? handleCheck : undefined}
                onSelect={multiple ? undefined : handleSelect}
              />
            ) : (
              <div className="department-tree-empty">暂无匹配的部门</div>
            )}
          </div>
          <div className="department-tree-summary">
            {multiple
              ? `已选 ${paths.length} 个部门`
              : paths[0]
                ? `已选：${paths[0]}`
                : "尚未选择部门"}
            {leafOnly ? " · 仅末级部门可选" : ""}
          </div>
        </div>
      )}
    </div>
  );
}
