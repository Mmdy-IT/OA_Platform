import { ConfigProvider } from "antd";
import zhCN from "antd/locale/zh_CN";
import { useEffect } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import {
  AuthProvider,
  HomeRedirect,
  RequireAuth,
  RequirePermission,
  RequireRole,
} from "./auth";
import { AppLayout } from "./components/AppLayout";
import { AdminPermissionsPage } from "./pages/AdminPermissionsPage";
import { ApprovalCatalogPage } from "./pages/ApprovalCatalogPage";
import { ApprovalCenterPage } from "./pages/ApprovalCenterPage";
import { ApprovalDataPage } from "./pages/ApprovalDataPage";
import { ApprovalFlowsPage } from "./pages/ApprovalFlowsPage";
import { ApprovalHandoverPage } from "./pages/ApprovalHandoverPage";
import { ApprovalLaunchPage } from "./pages/ApprovalLaunchPage";
import { BundleRulesPage } from "./pages/BundleRulesPage";
import { ContractDetailPage } from "./pages/ContractDetailPage";
import { DashboardPage } from "./pages/DashboardPage";
import { EditContractPage } from "./pages/EditContractPage";
import { GenericApprovalCreatePage } from "./pages/GenericApprovalCreatePage";
import { GenericApprovalDetailPage } from "./pages/GenericApprovalDetailPage";
import { LoginPage } from "./pages/LoginPage";
import { MaterialCatalogPage } from "./pages/MaterialCatalogPage";
import { MobilePreviewPage } from "./pages/MobilePreviewPage";
import { NewContractPage } from "./pages/NewContractPage";
import { NoAccessPage } from "./pages/NoAccessPage";
import { NotFoundPage } from "./pages/NotFoundPage";
import { PartyDirectoryPage } from "./pages/PartyDirectoryPage";
import { PermissionRequestPage } from "./pages/PermissionRequestPage";
import { ProcurementPage } from "./pages/ProcurementPage";
import { PurchaseOrderFormPage } from "./pages/PurchaseOrderFormPage";
import { SupplyChainPage } from "./pages/SupplyChainPage";
import { TemplateEditorPage } from "./pages/TemplateEditorPage";
import { TemplatesPage } from "./pages/TemplatesPage";
import { MobileContractDetailPage } from "./mobile/MobileContractDetailPage";
import { MobileContractsPage } from "./mobile/MobileContractsPage";
import { MobileBundleRulesPage } from "./mobile/MobileBundleRulesPage";
import { MobileHomePage } from "./mobile/MobileHomePage";
import { MobileLayout } from "./mobile/MobileLayout";
import { MobileMyPage } from "./mobile/MobileMyPage";
import { MobileAdminPermissionsPage } from "./mobile/MobileAdminPermissionsPage";
import { MobileApprovalCatalogPage } from "./mobile/MobileApprovalCatalogPage";
import { MobileApprovalCenterPage } from "./mobile/MobileApprovalCenterPage";
import { MobileApprovalDataPage } from "./mobile/MobileApprovalDataPage";
import { MobileApprovalHandoverPage } from "./mobile/MobileApprovalHandoverPage";
import { MobileApprovalLaunchPage } from "./mobile/MobileApprovalLaunchPage";
import { MobileGenericApprovalCreatePage } from "./mobile/MobileGenericApprovalCreatePage";
import { MobileGenericApprovalDetailPage } from "./mobile/MobileGenericApprovalDetailPage";
import { MobilePartyPage } from "./mobile/MobilePartyPage";
import { MobilePermissionRequestPage } from "./mobile/MobilePermissionRequestPage";
import { MobileProcurementPage } from "./mobile/MobileProcurementPage";
import { MobileSupplyChainPage } from "./mobile/MobileSupplyChainPage";
import { MobileReviewsPage } from "./mobile/MobileReviewsPage";
import { MobileUnavailablePage } from "./mobile/MobileUnavailablePage";
import { useIsMobile } from "./mobile/useIsMobile";

const MIN_PAGE_SCALE = 0.7;

function useAdaptivePageScale() {
  useEffect(() => {
    let frame = 0;
    let baseWidth = 0;

    const apply = () => {
      frame = 0;
      const root = document.documentElement;
      const outerWidth = window.outerWidth || window.innerWidth;
      const viewportHeight = window.innerHeight;
      if (!baseWidth) baseWidth = outerWidth;
      const scale = Math.min(
        1,
        Math.max(MIN_PAGE_SCALE, outerWidth / Math.max(baseWidth, 1)),
      );

      if (scale < 0.999) {
        root.style.zoom = scale.toFixed(3);
      } else {
        root.style.removeProperty("zoom");
      }
      root.style.setProperty("--app-scale", String(scale));
      root.style.setProperty("--app-height", `${viewportHeight / scale}px`);
    };

    const schedule = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(apply);
    };

    apply();
    window.addEventListener("resize", schedule);
    window.addEventListener("orientationchange", schedule);
    return () => {
      window.removeEventListener("resize", schedule);
      window.removeEventListener("orientationchange", schedule);
      if (frame) window.cancelAnimationFrame(frame);
      document.documentElement.style.removeProperty("zoom");
      document.documentElement.style.removeProperty("--app-scale");
      document.documentElement.style.removeProperty("--app-height");
    };
  }, []);
}

export default function App() {
  useAdaptivePageScale();
  const isMobile = useIsMobile();

  return (
    <ConfigProvider
      locale={zhCN}
      theme={{
        token: {
          colorPrimary: "#465132",
          colorInfo: "#5C6948",
          colorSuccess: "#465132",
          colorWarning: "#5C6948",
          colorError: "#465132",
          colorText: "#465132",
          colorTextSecondary: "#5C6948",
          colorBorder: "#D5DACE",
          colorBgLayout: "#FCFCFB",
          colorBgContainer: "#FCFCFB",
          borderRadius: 10,
          controlHeight: 38,
          fontFamily:
            '"Inter", "PingFang SC", "Microsoft YaHei", "Segoe UI", system-ui, sans-serif',
          boxShadowSecondary: "0 18px 50px rgba(70, 81, 50, 0.12)",
        },
        components: {
          Button: {
            borderRadius: 9,
            fontWeight: 500,
            primaryShadow: "none",
          },
          Input: {
            activeShadow: "0 0 0 3px rgba(92, 105, 72, 0.12)",
          },
          Table: {
            headerBg: "#D5DACE",
            headerColor: "#465132",
            rowHoverBg: "#FCFCFB",
            borderColor: "#D5DACE",
          },
          Menu: {
            darkItemBg: "transparent",
            darkItemSelectedBg: "rgba(255, 255, 255, 0.10)",
            darkItemHoverBg: "rgba(255, 255, 255, 0.06)",
            darkItemColor: "rgba(222, 232, 247, 0.72)",
            darkItemSelectedColor: "#ffffff",
          },
          Timeline: {
            dotBg: "transparent",
          },
        },
      }}
    >
      <BrowserRouter>
        <AuthProvider>
          <Routes>
            <Route path="/login" element={<LoginPage />} />
            <Route path="/mobile-preview" element={<MobilePreviewPage />} />
            {!isMobile && (
            <Route element={<RequireAuth />}>
              <Route element={<AppLayout />}>
                <Route index element={<HomeRedirect />} />
                <Route
                  path="/dashboard"
                  element={
                    <RequirePermission permissions={["dashboard"]}>
                      <DashboardPage />
                    </RequirePermission>
                  }
                />
                <Route
                  path="/contract-overview"
                  element={<Navigate to="/approvals/launch" replace />}
                />
                <Route
                  path="/contracts"
                  element={<Navigate to="/approvals/launch" replace />}
                />
                <Route
                  path="/approvals"
                  element={<Navigate to="/approvals/launch" replace />}
                />
                <Route
                  path="/approvals/launch"
                  element={
                    <RequirePermission permissions={["approvals_launch"]}>
                      <ApprovalLaunchPage />
                    </RequirePermission>
                  }
                />
                <Route
                  path="/approvals/new"
                  element={
                    <RequirePermission permissions={["approvals_launch"]}>
                      <GenericApprovalCreatePage />
                    </RequirePermission>
                  }
                />
                <Route
                  path="/approval-requests/:id"
                  element={<GenericApprovalDetailPage />}
                />
                <Route
                  path="/approvals/center"
                  element={
                    <RequirePermission permissions={["approvals_center"]}>
                      <ApprovalCenterPage />
                    </RequirePermission>
                  }
                />
                <Route
                  path="/approvals/flows"
                  element={
                    <RequirePermission permissions={["templates", "approvals_catalog"]}>
                      <ApprovalFlowsPage />
                    </RequirePermission>
                  }
                />
                <Route
                  path="/approvals/data"
                  element={
                    <RequirePermission permissions={["approvals_data"]}>
                      <ApprovalDataPage />
                    </RequirePermission>
                  }
                />
                <Route
                  path="/approvals/handover"
                  element={
                    <RequirePermission permissions={["approvals_handover"]}>
                      <ApprovalHandoverPage />
                    </RequirePermission>
                  }
                />
                <Route
                  path="/approvals/catalog"
                  element={
                    <RequirePermission permissions={["approvals_catalog"]}>
                      <ApprovalCatalogPage />
                    </RequirePermission>
                  }
                />
                <Route
                  path="/approvals/access"
                  element={<Navigate to="/admin/permissions" replace />}
                />
                <Route
                  path="/contracts/new"
                  element={
                    <RequirePermission permissions={["contracts"]}>
                      <NewContractPage />
                    </RequirePermission>
                  }
                />
                <Route
                  path="/contracts/:id"
                  element={
                    <RequirePermission permissions={["contracts", "reviews"]}>
                      <ContractDetailPage />
                    </RequirePermission>
                  }
                />
                <Route
                  path="/contracts/:id/edit"
                  element={
                    <RequirePermission permissions={["contracts"]}>
                      <EditContractPage />
                    </RequirePermission>
                  }
                />
                <Route
                  path="/reviews"
                  element={<Navigate to="/approvals/center" replace />}
                />
                <Route
                  path="/party-a"
                  element={
                    <RequirePermission permissions={["party_a"]}>
                      <PartyDirectoryPage partyType="甲方" />
                    </RequirePermission>
                  }
                />
                <Route
                  path="/parties"
                  element={
                    <RequirePermission permissions={["parties"]}>
                      <PartyDirectoryPage partyType="乙方" />
                    </RequirePermission>
                  }
                />
                <Route
                  path="/templates"
                  element={
                    <RequirePermission permissions={["templates"]}>
                      <TemplatesPage />
                    </RequirePermission>
                  }
                />
                <Route
                  path="/approval-flows"
                  element={<Navigate to="/approvals/flows" replace />}
                />
                <Route
                  path="/templates/new"
                  element={
                    <RequirePermission permissions={["templates"]}>
                      <TemplateEditorPage />
                    </RequirePermission>
                  }
                />
                <Route
                  path="/templates/:id/edit"
                  element={
                    <RequirePermission permissions={["templates"]}>
                      <TemplateEditorPage />
                    </RequirePermission>
                  }
                />
                <Route
                  path="/bundle-rules"
                  element={
                    <RequirePermission permissions={["bundle_rules"]}>
                      <BundleRulesPage />
                    </RequirePermission>
                  }
                />
                <Route
                  path="/procurement/orders/new"
                  element={
                    <RequirePermission permissions={["procurement_orders"]}>
                      <PurchaseOrderFormPage />
                    </RequirePermission>
                  }
                />
                <Route
                  path="/procurement/orders/:orderId/edit"
                  element={
                    <RequirePermission permissions={["procurement_orders"]}>
                      <PurchaseOrderFormPage />
                    </RequirePermission>
                  }
                />
                <Route
                  path="/procurement/materials"
                  element={
                    <RequirePermission permissions={["procurement_orders"]}>
                      <MaterialCatalogPage />
                    </RequirePermission>
                  }
                />
                <Route
                  path="/procurement/*"
                  element={
                    <RequirePermission
                      permissions={[
                        "procurement_requirements",
                        "procurement_orders",
                        "procurement_supplier_access",
                        "procurement_analysis",
                      ]}
                    >
                      <ProcurementPage />
                    </RequirePermission>
                  }
                />
                <Route
                  path="/supplychain/*"
                  element={
                    <RequirePermission
                      permissions={[
                        "supplychain_suppliers",
                        "supplychain_delivery",
                        "supplychain_quality",
                        "supplychain_exceptions",
                        "supplychain_performance",
                      ]}
                    >
                      <SupplyChainPage />
                    </RequirePermission>
                  }
                />
                <Route
                  path="/permission-requests"
                  element={<PermissionRequestPage />}
                />
                <Route
                  path="/admin/permissions"
                  element={
                    <RequireRole roles={["admin"]}>
                      <AdminPermissionsPage />
                    </RequireRole>
                  }
                />
                <Route path="/no-access" element={<NoAccessPage />} />
                <Route path="*" element={<NotFoundPage />} />
              </Route>
            </Route>
            )}
            {isMobile && (
              <Route element={<RequireAuth />}>
                <Route element={<MobileLayout />}>
                  <Route index element={<HomeRedirect />} />
                  <Route
                    path="/dashboard"
                    element={
                      <RequirePermission permissions={["dashboard"]}>
                        <MobileHomePage />
                      </RequirePermission>
                    }
                  />
                  <Route
                    path="/contracts"
                    element={
                      <RequirePermission permissions={["contracts", "reviews"]}>
                        <MobileContractsPage />
                      </RequirePermission>
                    }
                  />
                  <Route
                    path="/approvals/launch"
                    element={
                      <RequirePermission permissions={["approvals_launch"]}>
                        <MobileApprovalLaunchPage />
                      </RequirePermission>
                    }
                  />
                  <Route
                    path="/approvals/new"
                    element={
                      <RequirePermission permissions={["approvals_launch"]}>
                        <MobileGenericApprovalCreatePage />
                      </RequirePermission>
                    }
                  />
                  <Route
                    path="/approval-requests/:id"
                    element={<MobileGenericApprovalDetailPage />}
                  />
                  <Route
                    path="/approvals/center"
                    element={
                      <RequirePermission permissions={["approvals_center"]}>
                        <MobileApprovalCenterPage />
                      </RequirePermission>
                    }
                  />
                  <Route
                    path="/approvals/data"
                    element={
                      <RequirePermission permissions={["approvals_data"]}>
                        <MobileApprovalDataPage />
                      </RequirePermission>
                    }
                  />
                  <Route
                    path="/approvals/catalog"
                    element={
                      <RequirePermission permissions={["approvals_catalog"]}>
                        <MobileApprovalCatalogPage />
                      </RequirePermission>
                    }
                  />
                  <Route
                    path="/approvals/handover"
                    element={
                      <RequirePermission permissions={["approvals_handover"]}>
                        <MobileApprovalHandoverPage />
                      </RequirePermission>
                    }
                  />
                  <Route
                    path="/contracts/:id"
                    element={
                      <RequirePermission permissions={["contracts", "reviews"]}>
                        <MobileContractDetailPage />
                      </RequirePermission>
                    }
                  />
                  <Route
                    path="/reviews"
                    element={
                      <RequirePermission permissions={["reviews"]}>
                        <MobileReviewsPage />
                      </RequirePermission>
                    }
                  />
                  <Route
                    path="/party-a"
                    element={
                      <RequirePermission permissions={["party_a"]}>
                        <MobilePartyPage partyType="甲方" />
                      </RequirePermission>
                    }
                  />
                  <Route
                    path="/bundle-rules"
                    element={
                      <RequirePermission permissions={["bundle_rules"]}>
                        <MobileBundleRulesPage />
                      </RequirePermission>
                    }
                  />
                  <Route
                    path="/parties"
                    element={
                      <RequirePermission permissions={["parties"]}>
                        <MobilePartyPage partyType="乙方" />
                      </RequirePermission>
                    }
                  />
                  <Route
                    path="/procurement/*"
                    element={
                      <RequirePermission
                        permissions={[
                          "procurement_requirements",
                          "procurement_orders",
                          "procurement_supplier_access",
                          "procurement_analysis",
                        ]}
                      >
                        <MobileProcurementPage />
                      </RequirePermission>
                    }
                  />
                  <Route
                    path="/supplychain/*"
                    element={
                      <RequirePermission
                        permissions={[
                          "supplychain_suppliers",
                          "supplychain_delivery",
                          "supplychain_quality",
                          "supplychain_exceptions",
                          "supplychain_performance",
                        ]}
                      >
                        <MobileSupplyChainPage />
                      </RequirePermission>
                    }
                  />
                  <Route path="/permission-requests" element={<MobilePermissionRequestPage />} />
                  <Route
                    path="/admin/permissions"
                    element={
                      <RequireRole roles={["admin"]}>
                        <MobileAdminPermissionsPage />
                      </RequireRole>
                    }
                  />
                  <Route path="/my" element={<MobileMyPage />} />
                  <Route path="/no-access" element={<NoAccessPage />} />
                  <Route path="*" element={<MobileUnavailablePage />} />
                </Route>
              </Route>
            )}
            <Route path="*" element={<Navigate to="/dashboard" replace />} />
          </Routes>
        </AuthProvider>
      </BrowserRouter>
    </ConfigProvider>
  );
}
