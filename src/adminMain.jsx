import "./utils/safariCompat";
import { initAntiTamperDefense } from "./utils/antiTamperDefense";
initAntiTamperDefense();

import React from "react";
import ReactDOM from "react-dom/client";
import AdminPortalApp from "./AdminPortalApp";
import GlobalErrorBoundary from "./components/GlobalErrorBoundary";
import "./styles.css";

const rootElement = document.getElementById("root");

if (rootElement) {
  ReactDOM.createRoot(rootElement).render(
    <React.StrictMode>
      <GlobalErrorBoundary>
        <AdminPortalApp />
      </GlobalErrorBoundary>
    </React.StrictMode>
  );
}
