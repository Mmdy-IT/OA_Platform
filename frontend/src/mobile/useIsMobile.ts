import { useSyncExternalStore } from "react";

const MOBILE_QUERY = "(max-width: 1024px)";
const DEVICE_MODE_KEY = "oa_device_mode";

function hasMobileUserAgent(): boolean {
  const ua = navigator.userAgent || "";
  if (/Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini|Mobile|HarmonyOS|Lark|Feishu/i.test(ua)) {
    return true;
  }
  return /Macintosh/i.test(ua) && navigator.maxTouchPoints > 1;
}

function getSnapshot(): boolean {
  if (typeof window === "undefined") return false;
  const forced = window.localStorage.getItem(DEVICE_MODE_KEY);
  if (forced === "desktop") return false;
  if (forced === "mobile") return true;
  return hasMobileUserAgent() && window.matchMedia(MOBILE_QUERY).matches;
}

function subscribe(callback: () => void): () => void {
  const media = window.matchMedia(MOBILE_QUERY);
  media.addEventListener?.("change", callback);
  window.addEventListener("resize", callback);
  window.addEventListener("orientationchange", callback);
  return () => {
    media.removeEventListener?.("change", callback);
    window.removeEventListener("resize", callback);
    window.removeEventListener("orientationchange", callback);
  };
}

export function useIsMobile(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot, () => false);
}

export function switchToDesktopMode(): void {
  window.localStorage.setItem(DEVICE_MODE_KEY, "desktop");
  window.location.assign("/dashboard");
}

export function switchToMobileMode(): void {
  window.localStorage.setItem(DEVICE_MODE_KEY, "mobile");
  window.location.assign("/dashboard");
}

export function clearDeviceMode(): void {
  window.localStorage.removeItem(DEVICE_MODE_KEY);
}
