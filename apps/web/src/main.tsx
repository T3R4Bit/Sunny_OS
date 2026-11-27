import "@fontsource-variable/geist";
import "@fontsource-variable/geist-mono";
import "@parhelion/ui/tokens.css";
import "@parhelion/ui/base.css";
import "./styles.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { boot } from "./lib/core";
import { isDesktop } from "./lib/platform";
import App from "./shell/App";

void boot(location.pathname.startsWith("/kiosk"));

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

// The desktop shell times its cold start up to this first painted frame.
if (isDesktop) {
  requestAnimationFrame(() =>
    setTimeout(() => {
      void import("@tauri-apps/api/core").then(({ invoke }) => invoke("app_ready"));
    }),
  );
}
